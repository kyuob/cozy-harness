import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { defaultStatePath } from '../src/server/persistence.ts';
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

function containsCozyHook(obj: unknown): boolean {
  const text = JSON.stringify(obj ?? {});
  return text.includes('cozy-hook.ts') || text.includes('\\" hook --provider');
}

export function mergeClaudeHooks(existing: Record<string, unknown>, hookScript = HOOK_SCRIPT): {
  changed: boolean;
  next: Record<string, unknown>;
} {
  if (containsCozyHook(existing)) return { changed: false, next: existing };
  const cmd = `${hookPrefix(hookScript)} --provider claude`;
  const hooks = (existing.hooks && typeof existing.hooks === 'object' && !Array.isArray(existing.hooks))
    ? { ...(existing.hooks as Record<string, unknown>) }
    : {};

  const withMatcher = ['PreToolUse', 'PostToolUse', 'PermissionRequest'];
  const withoutMatcher = ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd'];

  for (const ev of withMatcher) {
    const arr = Array.isArray(hooks[ev]) ? [...(hooks[ev] as unknown[])] : [];
    arr.push({ matcher: '*', hooks: [{ type: 'command', command: cmd, async: true }] });
    hooks[ev] = arr;
  }
  for (const ev of withoutMatcher) {
    const arr = Array.isArray(hooks[ev]) ? [...(hooks[ev] as unknown[])] : [];
    arr.push({ hooks: [{ type: 'command', command: cmd, async: true }] });
    hooks[ev] = arr;
  }
  return { changed: true, next: { ...existing, hooks } };
}

export function mergeCodexHooks(existing: Record<string, unknown>, hookScript = HOOK_SCRIPT): {
  changed: boolean;
  next: Record<string, unknown>;
} {
  if (containsCozyHook(existing)) return { changed: false, next: existing };
  const cmd = `${hookPrefix(hookScript)} --provider codex`;
  const hooks = (existing.hooks && typeof existing.hooks === 'object' && !Array.isArray(existing.hooks))
    ? { ...(existing.hooks as Record<string, unknown>) }
    : {};

  for (const ev of ['PreToolUse', 'PostToolUse']) {
    const arr = Array.isArray(hooks[ev]) ? [...(hooks[ev] as unknown[])] : [];
    arr.push({ matcher: '*', hooks: [{ type: 'command', command: cmd, async: true, timeout: 2 }] });
    hooks[ev] = arr;
  }
  const stopArr = Array.isArray(hooks.Stop) ? [...(hooks.Stop as unknown[])] : [];
  stopArr.push({ hooks: [{ type: 'command', command: cmd, async: true, timeout: 2 }] });
  hooks.Stop = stopArr;

  return { changed: true, next: { ...existing, hooks } };
}

export function mergeAntigravityHooks(existing: Record<string, unknown>, hookScript = HOOK_SCRIPT): {
  changed: boolean;
  next: Record<string, unknown>;
} {
  if (containsCozyHook(existing)) return { changed: false, next: existing };
  const wrap = (reply: string) =>
    `payload=$(cat); (printf '%s' "$payload" | ${hookPrefix(hookScript)} --provider antigravity) </dev/null >/dev/null 2>&1 & printf '%s\\n' '${reply}'`;
  return {
    changed: true,
    next: {
      ...existing,
      'cozy-harness': {
        PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: wrap('{"decision":"allow"}'), timeout: 2 }] }],
        PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: wrap('{}'), timeout: 2 }] }],
        Stop: [{ hooks: [{ type: 'command', command: wrap('{"decision":""}'), timeout: 2 }] }],
      },
    },
  };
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

export async function runDoctor(): Promise<void> {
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
  const hookFiles: Array<[string, string]> = [
    ['Claude Code', join(home, '.claude', 'settings.json')],
    ['Codex CLI', join(home, '.codex', 'hooks.json')],
    ['Antigravity CLI', join(home, '.gemini', 'config', 'hooks.json')],
  ];
  for (const [label, fp] of hookFiles) {
    let installed: boolean;
    try {
      installed = containsCozyHook(readConfig(fp));
    } catch {
      console.log(`  ❌ ${label}: unreadable configuration (${fp})`);
      continue;
    }
    console.log(installed ? `  ✅ ${label}: connected (${fp})` : `  ⚠️  ${label}: not connected (run "bun run setup --${label.split(' ')[0]!.toLowerCase()}")`);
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
    const { changed, next } = t.merge(existing);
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
    await runDoctor();
  } else if (cmd === 'setup') {
    runSetup(rest);
  } else {
    console.log('Usage: bun run scripts/cli-tools.ts <doctor|setup> [--claude] [--codex] [--antigravity] [--dry-run]');
  }
}
