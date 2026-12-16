import { constants, closeSync, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import type { AgentChefSlot } from '../shared/types.ts';
import type { WorkspaceAgent, WorkspaceDetail, WorkspaceSummary } from '../shared/workspace.ts';

type Session = Pick<AgentChefSlot, 'cwd' | 'state' | 'lastEventAt' | 'synthetic'>;
const maxFileBytes = 256 * 1024;
const ruleFiles = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'] as const;
const noCache = { 'Cache-Control': 'no-store' };

function gitRoot(cwd: string): string | undefined {
  try {
    const path = realpathSync(cwd);
    if (!lstatSync(path).isDirectory()) return;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const result = Bun.spawnSync(['git', '-C', path, 'rev-parse', '--show-toplevel'], {
      stdout: 'pipe', stderr: 'ignore', timeout: 300, env,
    });
    if (result.exitCode !== 0) return;
    const root = realpathSync(result.stdout.toString().replace(/\r?\n$/, ''));
    if (path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)) return root;
  } catch {
    // Sessions may outlive moved checkouts or have no Git worktree.
  }
}

// A folder that holds agent setup marks the workspace, so a session in a nested repo
// (or in a folder that is not a Git repo at all) still groups under the project it belongs to.
const markers = ['AGENTS.md', 'CLAUDE.md', '.claude', '.ai-state'];

function hasMarker(dir: string): boolean {
  return markers.some((name) => {
    try {
      const info = lstatSync(join(dir, name));
      return info.isFile() || info.isDirectory(); // a symlinked marker does not count
    } catch {
      return false;
    }
  });
}

function realHome(): string {
  try { return realpathSync(homedir()); } catch { return homedir(); }
}

// Nearest ancestor with agent setup → else Git root → else the folder itself.
// The home folder is never a workspace (its ~/.claude is global config, not a project).
export function workspaceRoot(cwd: string, home = realHome()): string | undefined {
  let start: string;
  try {
    start = realpathSync(cwd);
    if (!lstatSync(start).isDirectory()) return;
  } catch {
    return;
  }
  for (let dir = start; dir !== home && dir !== dirname(dir); dir = dirname(dir)) {
    if (hasMarker(dir)) return dir;
  }
  const git = gitRoot(start);
  if (git && git !== home) return git;
  return start === home ? undefined : start;
}

export function workspaces(chefs: readonly Session[]) {
  const rootsByCwd = new Map<string, string | undefined>();
  const groups = new Map<string, Omit<WorkspaceSummary, 'id'> & Pick<WorkspaceDetail, 'states'>>();
  for (const chef of chefs) {
    if (chef.synthetic || !chef.cwd || !isAbsolute(chef.cwd)) continue;
    if (!rootsByCwd.has(chef.cwd)) rootsByCwd.set(chef.cwd, workspaceRoot(chef.cwd));
    const path = rootsByCwd.get(chef.cwd);
    if (!path) continue;
    const group = groups.get(path) ?? { name: basename(path), path, sessions: 0, lastActiveAt: 0, states: {} };
    group.sessions++;
    group.lastActiveAt = Math.max(group.lastActiveAt, chef.lastEventAt);
    group.states[chef.state] = (group.states[chef.state] ?? 0) + 1;
    groups.set(path, group);
  }
  return [...groups.values()]
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt || a.path.localeCompare(b.path))
    .map((group, id) => ({ ...group, id }));
}

// Each lookup descends only through known directories; symlinks are never followed.
function directory(root: string, parts: string[]): string | undefined {
  let path = root;
  try {
    for (const part of parts) {
      const child = join(path, part);
      if (!lstatSync(child).isDirectory()) return;
      const canonical = realpathSync(child);
      if (dirname(canonical) !== path) return;
      path = canonical;
    }
    return path;
  } catch { /* missing, moved or inaccessible */ }
}

function entries(root: string, parts: string[], limit = 256) {
  const path = directory(root, parts);
  if (!path) return;
  try {
    const dir = opendirSync(path);
    try {
      const result = [];
      for (let i = 0; i < limit; i++) {
        const entry = dir.readSync();
        if (!entry) break;
        result.push(entry);
      }
      return result.sort((a, b) => a.name.localeCompare(b.name));
    } finally {
      dir.closeSync();
    }
  } catch { /* a directory can disappear during refresh */ }
}

function regularFile(root: string, parts: string[]): string | undefined {
  const parent = directory(root, parts.slice(0, -1));
  if (!parent) return;
  const file = join(parent, parts.at(-1)!);
  try {
    if (!lstatSync(file).isFile()) return;
    const canonical = realpathSync(file);
    if (dirname(canonical) === parent) return canonical;
  } catch { /* absent or excluded */ }
}

function read(root: string, parts: string[]): string | undefined {
  const file = regularFile(root, parts);
  if (!file) return;
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.size > maxFileBytes) return;
      const buffer = Buffer.alloc(info.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const bytes = readSync(fd, buffer, offset, buffer.length - offset, null);
        if (!bytes) break;
        offset += bytes;
      }
      if (offset <= info.size) return buffer.toString('utf8', 0, offset);
    } finally {
      closeSync(fd);
    }
  } catch { /* absent or unreadable */ }
}

function frontmatter(text: string): string | undefined {
  return text.match(/^\uFEFF?---[^\S\r\n]*\r?\n([\s\S]*?)\r?\n---[^\S\r\n]*(?:\r?\n|$)/)?.[1];
}

function field(text: string, key: string, separator = ':'): string | undefined {
  const value = text.match(new RegExp(`^${key}[ \\t]*${separator}[ \\t]*(.*)$`, 'm'))?.[1]?.trim();
  if (!value) return;
  const line = /^(?:[|>][-+]?|"""|''')$/.test(value)
    ? text.match(new RegExp(`^${key}[ \\t]*${separator}[^\\r\\n]*\\r?\\n[ \\t]+([^\\r\\n]+)`, 'm'))?.[1]?.trim()
    : value;
  return line?.replace(/^(['"])(.*)\1$/, '$2').slice(0, 180) || undefined;
}

function record(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return;
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* malformed configuration stays absent */ }
}

function hookCount(value: unknown): number | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  let count = 0;
  for (const groups of Object.values(value)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (Array.isArray(group?.hooks)) {
        count += group.hooks.filter((hook: unknown) => hook && typeof hook === 'object' && typeof (hook as { type?: unknown }).type === 'string').length;
      } else if (typeof group?.type === 'string') {
        count++;
      }
    }
  }
  return count;
}

const todoFiles = [['TODO.md'], ['docs', 'TODO.md']];
const agentSources = [['.claude', 'claude'], ['.codex', 'codex']] as const;

function readMetadata(detail: WorkspaceDetail): WorkspaceDetail {
  const root = detail.path;
  const agents: WorkspaceAgent[] = [];
  for (const [config, source] of agentSources) {
    for (const entry of entries(root, [config, 'agents']) ?? []) {
      if (!entry.isFile() || !/\.(md|toml)$/i.test(entry.name)) continue;
      const text = read(root, [config, 'agents', entry.name]);
      if (text === undefined) continue;
      const toml = entry.name.endsWith('.toml');
      const meta = toml ? text.split(/^\s*\[/m, 1)[0] ?? '' : frontmatter(text) ?? '';
      const separator = toml ? '=' : ':';
      agents.push({
        source,
        name: field(meta, 'name', separator) ?? entry.name.replace(/\.[^.]+$/, ''),
        description: field(meta, 'description', separator),
        model: field(meta, 'model', separator),
      });
    }
  }
  const skills = [];
  for (const entry of entries(root, ['.claude', 'skills']) ?? []) {
    if (!entry.isDirectory()) continue;
    const file = read(root, ['.claude', 'skills', entry.name, 'SKILL.md']);
    if (file !== undefined) skills.push(field(frontmatter(file) ?? '', 'name') ?? entry.name);
  }

  const rules: NonNullable<WorkspaceDetail['rules']> = {};
  for (const name of ruleFiles) {
    const file = regularFile(root, [name]);
    if (file) {
      try {
        const info = lstatSync(file);
        if (info.isFile()) rules[name] = info.size;
      } catch { /* file changed during refresh */ }
    }
  }

  let todos: WorkspaceDetail['todos'];
  for (const parts of todoFiles) {
    const text = read(root, parts);
    if (text === undefined) continue;
    todos ??= { open: 0, done: 0 };
    todos.open += (text.match(/^[ \t]*- \[ \](?=\s|$)/gm) ?? []).length;
    todos.done += (text.match(/^[ \t]*- \[x\](?=\s|$)/gim) ?? []).length;
  }
  const hooks = hookCount(record(read(root, ['.claude', 'settings.json']))?.hooks);

  const aiState: NonNullable<WorkspaceDetail['aiState']> = {};
  const claims = entries(root, ['.ai-state', 'active']);
  if (claims) {
    aiState.active = claims.filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md').length;
  }
  const goals = entries(root, ['.ai-state', 'goals'], 4096);
  if (goals) {
    aiState.goals = { done: 0, total: 0 };
    for (const entry of goals) {
      if (!entry.isDirectory()) continue;
      const status = record(read(root, ['.ai-state', 'goals', entry.name, 'goal.json']))?.status;
      if (typeof status !== 'string') continue;
      aiState.goals.total++;
      if (status === 'complete') aiState.goals.done++;
    }
  }
  const decisions = read(root, ['.ai-state', 'decisions.md']);
  if (decisions !== undefined) {
    aiState.decisions = (decisions.match(/^##\s+\S.+$/gm) ?? decisions.match(/^[-*]\s+\S.+$/gm) ?? []).length;
  }
  return {
    ...detail,
    ...(agents.length ? { agents } : {}),
    ...(skills.length ? { skills } : {}),
    ...(Object.keys(rules).length ? { rules } : {}),
    ...(todos ? { todos } : {}),
    ...(hooks !== undefined ? { hooks } : {}),
    ...(Object.keys(aiState).length ? { aiState } : {}),
  };
}

export function workspaceResponse(url: URL, chefs: readonly Session[]): Response {
  if (url.pathname === '/api/workspaces') {
    const list: WorkspaceSummary[] = workspaces(chefs).map(({ states: _states, ...summary }) => summary);
    return Response.json(list, { headers: noCache });
  }
  const id = url.searchParams.get('id');
  if (id !== null && /^(0|[1-9]\d*)$/.test(id) && [...url.searchParams.keys()].length === 1) {
    const detail = workspaces(chefs)[Number(id)];
    if (detail) return Response.json(readMetadata(detail), { headers: noCache });
  }
  return Response.json({ error: 'Workspace not found' }, { status: 404, headers: noCache });
}
