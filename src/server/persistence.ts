import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { OrderTicket, ServedDish } from '../shared/types.ts';

export interface PersistedKitchenData {
  version: 1;
  savedAt: number;
  orders: OrderTicket[];
  servedDishes: ServedDish[];
}

const MAX_PERSISTED_ITEMS = 50;
let lastSavedSignature = '';

export function defaultStatePath(): string {
  return process.env.COZY_HARNESS_STATE_PATH ?? join(homedir(), '.cozy-harness', 'state.json');
}

export function loadPersistedState(filePath = defaultStatePath()): { orders: OrderTicket[]; servedDishes: ServedDish[] } {
  if (!filePath || filePath === ':memory:' || !existsSync(filePath)) {
    return { orders: [], servedDishes: [] };
  }
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedKitchenData>;
    const orders = Array.isArray(parsed.orders)
      ? parsed.orders.filter((o) => !o?.synthetic).slice(-MAX_PERSISTED_ITEMS)
      : [];
    const servedDishes = Array.isArray(parsed.servedDishes)
      ? parsed.servedDishes.filter((d) => !d?.synthetic).slice(-MAX_PERSISTED_ITEMS)
      : [];
    return { orders, servedDishes };
  } catch {
    return { orders: [], servedDishes: [] };
  }
}

export function savePersistedState(
  data: { orders: OrderTicket[]; servedDishes: ServedDish[] },
  filePath = defaultStatePath(),
): void {
  if (!filePath || filePath === ':memory:') return;
  try {
    const orders = data.orders.filter((o) => !o.synthetic).slice(-MAX_PERSISTED_ITEMS);
    const servedDishes = data.servedDishes.filter((d) => !d.synthetic).slice(-MAX_PERSISTED_ITEMS);
    const signature = JSON.stringify({ filePath, orders, servedDishes });
    if (signature === lastSavedSignature) return;

    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    const payload: PersistedKitchenData = {
      version: 1,
      savedAt: Date.now(),
      orders,
      servedDishes,
    };
    const tmp = `${filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, filePath);
    lastSavedSignature = signature;
  } catch {
    // Never crash the dashboard on transient filesystem errors.
  }
}

export interface GitEvidence {
  branch: string | null;
  changedFiles: string[];
  vscodeUri: string | null;
}

export function collectGitEvidence(cwd?: string | null): GitEvidence {
  if (!cwd || !isAbsolute(cwd)) {
    return { branch: null, changedFiles: [], vscodeUri: null };
  }
  try {
    const st = statSync(cwd);
    if (!st.isDirectory()) return { branch: null, changedFiles: [], vscodeUri: null };
  } catch {
    return { branch: null, changedFiles: [], vscodeUri: null };
  }

  const vscodeUri = `vscode://file${encodeURI(cwd)}`;
  const gitEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  const baseArgs = ['git', '-c', 'core.fsmonitor=false', '--no-optional-locks', '-C', cwd];
  try {
    const br = Bun.spawnSync([...baseArgs, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      stdout: 'pipe',
      stderr: 'ignore',
      env: gitEnv,
      timeout: 500,
    });
    const branch = br.exitCode === 0 ? br.stdout.toString('utf8').trim() || null : null;
    if (!branch) return { branch: null, changedFiles: [], vscodeUri };

    const diff = Bun.spawnSync([...baseArgs, 'status', '--short'], {
      stdout: 'pipe',
      stderr: 'ignore',
      env: gitEnv,
      timeout: 500,
    });
    const changedFiles = diff.exitCode === 0
      ? diff.stdout
          .toString('utf8')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];
    return { branch, changedFiles, vscodeUri };
  } catch {
    return { branch: null, changedFiles: [], vscodeUri };
  }
}
