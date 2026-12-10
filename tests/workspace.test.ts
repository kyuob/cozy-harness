import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { KitchenHarnessState } from '../src/server/fsm.ts';
import { workspaceResponse, workspaceRoot } from '../src/server/workspace.ts';

const tempDirs: string[] = [];
function tempRepo(name: string) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cozy-workspace-')));
  tempDirs.push(tmp);
  const path = join(tmp, name);
  mkdirSync(path);
  expect(Bun.spawnSync(['git', 'init', '-q', path]).exitCode).toBe(0);
  return path;
}
function write(root: string, filename: string, contents: string) {
  const file = join(root, filename);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}
function chef(cwd: string, lastEventAt = 200, synthetic = false) {
  return { cwd, lastEventAt, synthetic, state: 'working' } as const;
}
const url = (path: string) => new URL(path, 'http://127.0.0.1');
afterEach(() => {
  for (const path of tempDirs.splice(0)) rmSync(path, { force: true, recursive: true });
});

test('groups real sessions by workspace root, deduplicated in activity order', async () => {
  const first = tempRepo('first');
  const second = tempRepo('second');
  const demo = tempRepo('demo');
  const nested = join(second, 'nested');
  mkdirSync(nested);
  const alias = join(dirname(second), 'alias');
  symlinkSync(nested, alias);
  const response = workspaceResponse(url('/api/workspaces'), [
    chef(first, 10), chef(nested, 20), chef(alias, 30), chef(demo, 40, true),
    chef(dirname(first), 50), chef('relative', 60), chef(join(first, 'missing'), 70),
  ]);
  expect(response.headers.get('cache-control')).toBe('no-store');
  // dirname(first) is a plain folder with no setup and no Git: it is used as-is.
  expect(await response.json()).toEqual([
    { id: 0, name: basename(dirname(first)), path: dirname(first), sessions: 1, lastActiveAt: 50 },
    { id: 1, name: 'second', path: second, sessions: 2, lastActiveAt: 30 },
    { id: 2, name: 'first', path: first, sessions: 1, lastActiveAt: 10 },
  ]);
});

test('reads the bounded metadata from the selected workspace and omits absent fields', async () => {
  const root = tempRepo('project');
  write(root, '.claude/agents/a.md', '---\nname: tester\ndescription: >-\n  Checks one thing.\n  Extra line.\nmodel: inherit\n---\nBody');
  write(root, '.codex/agents/b.toml', 'name = "builder"\nmodel = "sol"\n[config]\ndescription = "unused"\n');
  write(root, '.claude/skills/x/SKILL.md', '---\nname: release-check\n---\n# Release');
  write(root, 'AGENTS.md', '한글\n');
  write(root, 'TODO.md', '- [ ] Open\n- [x] Finished\n');
  write(root, 'docs/TODO.md', '  - [X] Finished too\n- [ ] New task\n');
  write(root, '.claude/settings.json', JSON.stringify({ hooks: {
    SessionStart: [{ hooks: [{ type: 'command' }, { type: 'command' }] }],
    Stop: [{ hooks: [{ type: 'command' }] }],
  } }));
  const response = workspaceResponse(url('/api/workspace?id=0'), [
    chef(root, 30), { ...chef(root, 42), state: 'done' },
  ]);
  expect(await response.json()).toEqual({
    id: 0, name: 'project', path: root, sessions: 2, lastActiveAt: 42, states: { working: 1, done: 1 },
    agents: [
      { source: 'claude', name: 'tester', description: 'Checks one thing.', model: 'inherit' },
      { source: 'codex', name: 'builder', model: 'sol' },
    ],
    skills: ['release-check'], rules: { 'AGENTS.md': 7 }, todos: { open: 2, done: 2 }, hooks: 3,
  });
});

test('only lists IDs from the current session list and rejects paths and duplicates', () => {
  const root = tempRepo('project');
  const sessions = [chef(root)];
  for (const query of ['', '?id=1', '?id=-1', '?id=00', '?id=0&id=0', '?id=0&path=/tmp', '?id=%2Ftmp', '?path=/tmp']) {
    expect(workspaceResponse(url('/api/workspace' + query), sessions).status).toBe(404);
  }
  expect(workspaceResponse(url('/api/workspace?id=0'), []).status).toBe(404);
});

test('uses the filesystem spelling of known files on case-insensitive volumes', async () => {
  const root = tempRepo('project');
  write(root, 'Docs/todo.md', '- [x] Done\n');
  const result = await workspaceResponse(url('/api/workspace?id=0'), [chef(root)]).json();
  expect(result.todos).toEqual(existsSync(join(root, 'docs/TODO.md')) ? { open: 0, done: 1 } : undefined);
});

test('summarizes the optional state without reading through symlinks or oversized files', async () => {
  const root = tempRepo('project');
  const other = tempRepo('other');
  write(root, '.ai-state/active/a.md', 'claim');
  write(root, '.ai-state/active/README.md', 'instructions');
  write(root, '.ai-state/goals/first/goal.json', '{"status":"complete"}');
  write(root, '.ai-state/goals/second/goal.json', '{"status":"active"}');
  write(root, '.ai-state/goals/invalid/goal.json', '{}');
  write(root, '.ai-state/decisions.md', '# Decisions\n## One\n- Detail\n## Two\n');
  write(root, 'TODO.md', '- [ ] ' + 'x'.repeat(256 * 1024));
  write(other, 'CLAUDE.md', 'sensitive file');
  write(other, 'docs/TODO.md', '- [x] Not from this workspace\n');
  symlinkSync(join(other, 'CLAUDE.md'), join(root, 'CLAUDE.md'));
  symlinkSync(join(other, 'docs'), join(root, 'docs'));
  const result = await workspaceResponse(url('/api/workspace?id=0'), [chef(root)]).json();
  expect(result.aiState).toEqual({ active: 1, goals: { done: 1, total: 2 }, decisions: 2 });
  expect(result.rules).toBeUndefined();
  expect(result.todos).toBeUndefined();
});

test('workspace data can be read from the real session snapshot while Demo is visible', async () => {
  const root = tempRepo('project');
  const state = new KitchenHarnessState();
  state.applyEvent({ sessionId: 'real', kind: 'session_start', cwd: root });
  state.setMode('demo');
  state.applyEvent({ sessionId: 'demo', kind: 'session_start', cwd: root }, true);
  expect(state.snapshot().chefs.map(({ id }) => id)).toEqual(['demo']);
  const response = workspaceResponse(url('/api/workspaces'), state.snapshot(Date.now(), 'live').chefs);
  expect(await response.json()).toEqual([expect.objectContaining({ path: root, sessions: 1 })]);
});

function tempDir() {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cozy-workspace-')));
  tempDirs.push(tmp);
  return tmp;
}

test('a non-Git folder with AGENTS.md is the workspace, also for sessions in its subfolders', () => {
  const root = tempDir();
  write(root, 'AGENTS.md', 'rules');
  mkdirSync(join(root, 'src', 'deep'), { recursive: true });
  expect(workspaceRoot(root)).toBe(root);
  expect(workspaceRoot(join(root, 'src', 'deep'))).toBe(root);
});

test('a nested Git repo without its own setup groups under the parent that has .claude', () => {
  const parent = tempDir();
  mkdirSync(join(parent, '.claude'));
  const repo = join(parent, 'app');
  mkdirSync(repo);
  expect(Bun.spawnSync(['git', 'init', '-q', repo]).exitCode).toBe(0);
  expect(workspaceRoot(join(repo))).toBe(parent);
  // Once the repo has its own CLAUDE.md, it is its own workspace.
  write(repo, 'CLAUDE.md', 'repo rules');
  expect(workspaceRoot(repo)).toBe(repo);
});

test('falls back to the folder itself, and never uses home or symlinked markers', () => {
  const plain = tempDir();
  expect(workspaceRoot(plain)).toBe(plain);
  expect(workspaceRoot(plain, plain)).toBeUndefined(); // the folder is "home"
  const home = tempDir();
  mkdirSync(join(home, '.claude'));
  mkdirSync(join(home, 'work'));
  expect(workspaceRoot(join(home, 'work'), home)).toBe(join(home, 'work'));
  const target = tempDir();
  write(target, 'AGENTS.md', 'elsewhere');
  const child = join(plain, 'child');
  mkdirSync(child);
  symlinkSync(join(target, 'AGENTS.md'), join(plain, 'AGENTS.md'));
  expect(workspaceRoot(child)).toBe(child);
});
