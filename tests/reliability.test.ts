import { afterEach, expect, test } from 'bun:test';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const homes: string[] = [];
function isolatedEnv() {
  const home = mkdtempSync(join(tmpdir(), 'cozy-regression-'));
  homes.push(home);
  return { ...process.env, HOME: home, USERPROFILE: home, COZY_TEST_HOME: home,
    PORT: undefined, COZY_HARNESS_URL: undefined, COZY_HARNESS_STATE_PATH: join(home, 'state.json') };
}
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }); });

test('setup preserves unreadable or non-object settings and existing backups', () => {
  const env = isolatedEnv();
  mkdirSync(join(env.HOME, '.claude'));
  const file = join(env.HOME, '.claude/settings.json');
  writeFileSync(file + '.cozy-bak', 'previous backup');
  for (const raw of ['{"existing":', '[]', 'null']) {
    writeFileSync(file, raw);
    const run = Bun.spawnSync([process.execPath, 'bin/cozy-harness.ts', 'setup', '--claude'], { env, stderr: 'pipe' });
    expect(run.exitCode).toBe(1);
    expect(run.stderr?.toString()).toContain(file);
    expect(readFileSync(file, 'utf8')).toBe(raw);
    expect(readFileSync(file + '.cozy-bak', 'utf8')).toBe('previous backup');
  }
});

async function until(predicate: () => Promise<boolean>, timeout = 9000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(80);
  }
  throw new Error('Expected dashboard state was not reached');
}

test('custom port survives setup, collision and a long final transcript write', async () => {
  const env = isolatedEnv();
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const port = String(probe.port);
  await probe.stop(true);
  const setup = [process.execPath, 'bin/cozy-harness.ts', 'setup', '--claude'];
  const configEnv = { ...env, PORT: port };
  expect(Bun.spawnSync([...setup, '--dry-run'], { env: configEnv }).exitCode).toBe(0);
  expect(existsSync(join(env.HOME, '.cozy-harness/port'))).toBe(false);
  expect(Bun.spawnSync(setup, { env: configEnv }).exitCode).toBe(0);

  const sessions = join(env.HOME, '.codex/sessions');
  mkdirSync(sessions, { recursive: true });
  const log = join(sessions, 'fixture-abcd1234.jsonl');
  writeFileSync(log, JSON.stringify({ type: 'session_meta', payload: { cwd: env.HOME } }) + '\n');
  const cmd = [process.execPath, 'src/server/index.ts'];
  const server = Bun.spawn(cmd, { env, stdout: 'ignore', stderr: 'pipe' });
  const url = 'http://127.0.0.1:' + port;
  const snapshot = async () => (await fetch(url + '/api/snapshot')).json();
  try {
    await until(async () => {
      try { return (await snapshot()).chefs.some((c: { id: string }) => c.id === 'codex:abcd1234'); }
      catch { return false; }
    });
    const duplicate = Bun.spawnSync(cmd, { env, stderr: 'pipe', timeout: 2000 });
    expect(duplicate.exitCode).toBe(1);
    expect(duplicate.stderr?.toString()).toContain('already in use');
    const hook = Bun.spawnSync([process.execPath, 'scripts/cozy-hook.ts', '--session', 'fixture-hook', '--kind', 'session_start'], { env });
    expect(hook.exitCode).toBe(0);
    expect((await snapshot()).chefs.some((c: { id: string }) => c.id === 'fixture-hook')).toBe(true);
    appendFileSync(log, [
      JSON.stringify({ type: 'metadata', padding: 'x'.repeat(68000) }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' } }),
    ].join('\n') + '\n');
    await until(async () => (await snapshot()).servedDishes.length > 0);
  } finally {
    server.kill();
    await server.exited;
  }
}, 15000);
