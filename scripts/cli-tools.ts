import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { defaultStatePath } from '../src/server/persistence.ts';
import { probeHook } from './cozy-hook.ts';
import { dashboardPort, hookUrl, portFile } from '../src/server/port.ts';
import { IS_COMPILED, ROOT_DIR } from '../src/server/paths.ts';

// Source/npm installs run the hook script with bun; the compiled binary calls itself with `hook`.
const HOOK_SCRIPT = IS_COMPILED ? process.execPath : resolve(join(ROOT_DIR, 'scripts', 'cozy-hook.ts'));

/** Command prefix for a hook: `bun "<script>.ts"` or `"<binary>" hook`. */
export function hookPrefix(hookScript: string): string {
  return hookScript.endsWith('.ts') ? `bun "${hookScript}"` : `"${hookScript}" hook`;
}

function getHome(): string {
  return process.env.COZY_TEST_HOME || homedir();
}

function readConfig(filePath: string): Record<string, unknown> {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a JSON object');
  return parsed as Record<string, unknown>;
}

type HookProvider = 'claude' | 'codex' | 'antigravity';
type Config = Record<string, unknown>;

const expectedEvents = {
  claude: ['PreToolUse', 'PostToolUse', 'PermissionRequest', 'SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd'],
  codex: ['PreToolUse', 'PostToolUse', 'Stop'],
  antigravity: ['PreToolUse', 'PostToolUse', 'Stop'],
};

function isConfig(value: unknown): value is Config {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasSender(entries: unknown, provider: HookProvider): boolean {
  if (!Array.isArray(entries)) return false;
  // Recognize the installed command and the piped Antigravity wrapper, not a filename in unrelated arguments.
  const sender = /(?:^|\|)\s*(?:(?:"[^"]*bun"|(?:[^\s"]*[/\\])?bun)\s+(?:"[^"]*cozy-hook\.ts"|[^\s"]*cozy-hook\.ts)|(?:"[^"]*cozy-harness(?:\.exe)?"|[^\s"]*cozy-harness(?:\.exe)?)\s+hook)\s+--provider\s+(claude|codex|antigravity)(?=\s|$|\))/;
  return entries.some(group => isConfig(group) && Array.isArray(group.hooks) &&
    group.hooks.some(h => isConfig(h) && h.type === 'command' && typeof h.command === 'string' &&
      sender.exec(h.command)?.[1] === provider));
}

function missingEvents(config: Config, provider: HookProvider): string[] {
  const groups = provider === 'antigravity' ? Object.values(config) : [config.hooks];
  return expectedEvents[provider].filter(event => !groups.some(group =>
    isConfig(group) && hasSender(group[event], provider)));
}

function mergeHooks(existing: Config, provider: HookProvider, hookScript: string) {
  const missing = missingEvents(existing, provider);
  if (!missing.length) return { changed: false, next: existing };
  const key = provider === 'antigravity' ? 'cozy-harness' : 'hooks';
  const previous = existing[key];
  if (previous !== undefined && !isConfig(previous)) throw new Error('Expected a hook group object');
  const hooks: Config = { ...previous };
  const cmd = `${hookPrefix(hookScript)} --provider ${provider}`;
  for (const event of missing) {
    const entries = hooks[event] ?? [];
    if (!Array.isArray(entries)) throw new Error(`Expected an array for ${event}`);
    const matcher = ['PreToolUse', 'PostToolUse', 'PermissionRequest'].includes(event) ? { matcher: '*' } : {};
    let command = cmd;
    if (provider === 'antigravity') {
      const replies: Record<string, string> = { PreToolUse: '{"decision":"allow"}', PostToolUse: '{}', Stop: '{"decision":""}' };
      command = `payload=$(cat); (printf '%s' "$payload" | ${cmd}) </dev/null >/dev/null 2>&1 & printf '%s\\n' '${replies[event]}'`;
    }
    const options = provider === 'antigravity' ? { timeout: 2 } : provider === 'codex' ? { async: true, timeout: 2 } : { async: true };
    hooks[event] = [...entries, { ...matcher, hooks: [{ type: 'command', command, ...options }] }];
  }
  return { changed: true, next: { ...existing, [key]: hooks } };
}

export function mergeClaudeHooks(existing: Config, hookScript = HOOK_SCRIPT) {
  return mergeHooks(existing, 'claude', hookScript);
}

export function mergeCodexHooks(existing: Config, hookScript = HOOK_SCRIPT) {
  return mergeHooks(existing, 'codex', hookScript);
}

export function mergeAntigravityHooks(existing: Config, hookScript = HOOK_SCRIPT) {
  return mergeHooks(existing, 'antigravity', hookScript);
}

function writeWithBackup(filePath: string, data: Record<string, unknown>, dryRun: boolean): void {
  if (dryRun) {
    console.log(`[dry-run] Would update ${filePath}`);
    return;
  }
  mkdirSync(dirname(filePath), { recursive: true });
  if (existsSync(filePath)) {
    copyFileSync(filePath, `${filePath}.cozy-bak`);
  }
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

export async function runDoctor(args: string[] = []): Promise<void> {
  const home = getHome();
  console.log('🩺 Cozy Harness Doctor\n');
  console.log(`✅ Bun runtime: v${Bun.version}`);

  const themesDir = join(ROOT_DIR, 'themes');
  const hasThemes = existsSync(themesDir);
  console.log(hasThemes ? `✅ Themes directory: ${themesDir}` : `❌ Missing themes directory: ${themesDir}`);

  const statePath = defaultStatePath();
  if (existsSync(statePath)) {
    const mode = (statSync(statePath).mode & 0o777).toString(8);
    console.log(`✅ State file: ${statePath} (mode 0${mode})`);
  } else {
    console.log(`ℹ️  State file not yet created (${statePath}) — will be created on first save`);
  }

  console.log('\n📂 Local Transcript Sources:');
  const sources: Array<[string, string]> = [
    ['Claude Code', join(home, '.claude', 'projects')],
    ['Codex CLI', join(home, '.codex', 'sessions')],
    ['Antigravity CLI', join(home, '.gemini', 'antigravity-cli', 'brain')],
  ];
  for (const [label, dir] of sources) {
    console.log(existsSync(dir) ? `  ✅ ${label}: ${dir}` : `  ℹ️  ${label}: not found (${dir})`);
  }

  console.log('\n🪝 Installed Hooks:');
  const hookFiles: Array<[HookProvider, string]> = [
    ['claude', join(home, '.claude', 'settings.json')],
    ['codex', join(home, '.codex', 'hooks.json')],
    ['antigravity', join(home, '.gemini', 'config', 'hooks.json')],
  ];
  for (const [provider, file] of hookFiles) {
    try {
      const missing = missingEvents(readConfig(file), provider);
      const present = expectedEvents[provider].filter(event => !missing.includes(event));
      console.log(`  ${provider} · configured: ${present.join(', ') || 'none'}`);
      if (missing.length) console.log(`    Missing: ${missing.join(', ')} (setup --${provider})`);
    } catch {
      console.log(`  ❌ ${provider}: unreadable configuration (${file})`);
    }
  }

  if (args.includes('--probe')) {
    const received = await probeHook();
    console.log(received ? '  ✅ Dashboard acknowledged the sender probe' : '  ❌ Sender probe was not acknowledged');
    if (!received) process.exitCode = 1;
  }
  console.log('\n🌐 Server Health:');
  const port = dashboardPort();
  const expectedUrl = `http://127.0.0.1:${port}/api/hook`;
  console.log(hookUrl() === expectedUrl ? `  Hook destination: ${expectedUrl}` : '  ⚠️ Hook URL override differs from the local dashboard endpoint');
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/snapshot`, { signal: AbortSignal.timeout(600) });
    if (res.ok) {
      const snap = (await res.json()) as { mode?: string; stats?: { activeCount?: number; servedCount?: number } };
      console.log(`  ✅ Running on http://127.0.0.1:${port} (mode=${snap.mode ?? '?'}, active=${snap.stats?.activeCount ?? 0}, done=${snap.stats?.servedCount ?? 0})`);
    } else {
      console.log(`  ⚠️  HTTP ${res.status} from http://127.0.0.1:${port}`);
    }
  } catch {
    console.log(`  ℹ️  Not running on port ${port} (start with "bun run dev")`);
  }
}

export function runSetup(args: string[]): void {
  const home = getHome();
  const dryRun = args.includes('--dry-run');
  const wantClaude = args.includes('--claude');
  const wantCodex = args.includes('--codex');
  const wantAgy = args.includes('--antigravity');
  const anyExplicit = wantClaude || wantCodex || wantAgy;

  const targets: Array<{ name: string; path: string; merge: typeof mergeClaudeHooks; enabled: boolean }> = [
    {
      name: 'Claude Code',
      path: join(home, '.claude', 'settings.json'),
      merge: mergeClaudeHooks,
      enabled: wantClaude || (!anyExplicit && existsSync(join(home, '.claude'))),
    },
    {
      name: 'Codex CLI',
      path: join(home, '.codex', 'hooks.json'),
      merge: mergeCodexHooks,
      enabled: wantCodex || (!anyExplicit && existsSync(join(home, '.codex'))),
    },
    {
      name: 'Antigravity CLI',
      path: join(home, '.gemini', 'config', 'hooks.json'),
      merge: mergeAntigravityHooks,
      enabled: wantAgy || (!anyExplicit && existsSync(join(home, '.gemini', 'config'))),
    },
  ];

  console.log(`🪝 Cozy Harness Hook Setup${dryRun ? ' (dry-run)' : ''}\n`);
  if (process.env.PORT !== undefined) {
    const port = dashboardPort();
    if (!dryRun) {
      const path = portFile();
      mkdirSync(dirname(path), { recursive: true });
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, String(port), { mode: 0o600 });
      renameSync(temporary, path);
    }
    console.log(`  Dashboard port: ${port}${dryRun ? ' (dry-run)' : ''}`);
  }
  let touched = 0;
  for (const t of targets) {
    if (!t.enabled) {
      console.log(`  ⏭️  ${t.name}: skipped (not detected; pass --${t.name.split(' ')[0]!.toLowerCase()} to force)`);
      continue;
    }
    let existing: Record<string, unknown>;
    try {
      existing = readConfig(t.path);
    } catch (error) {
      console.error(`  ❌ Skipping ${t.path}: ${error instanceof Error ? error.name : 'read error'}; check file permissions and JSON format.`);
      process.exitCode = 1;
      continue;
    }
    let result;
    try {
      result = t.merge(existing);
    } catch (error) {
      console.error(`  ❌ Skipping ${t.path}: ${error instanceof Error ? error.message : 'invalid hook group'}`);
      process.exitCode = 1;
      continue;
    }
    const { changed, next } = result;
    if (!changed) {
      console.log(`  ✅ ${t.name}: already configured (${t.path})`);
      continue;
    }
    writeWithBackup(t.path, next, dryRun);
    console.log(`  ✨ ${t.name}: ${dryRun ? 'would configure' : 'configured'} (${t.path})`);
    touched++;
  }
  console.log(touched ? '\nDone! Run "bun run doctor" to verify.' : '\nNo changes needed.');
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'doctor') {
    await runDoctor(rest);
  } else if (cmd === 'setup') {
    runSetup(rest);
  } else {
    console.log('Usage: bun run scripts/cli-tools.ts <doctor|setup> [--claude] [--codex] [--antigravity] [--dry-run]');
  }
}
