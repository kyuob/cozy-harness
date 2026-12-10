import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { ChefPositionMap, OrderTicket, ServedDish } from '../shared/types.ts';

export interface PersistedKitchenData {
  version: 1;
  savedAt: number;
  orders: OrderTicket[];
  servedDishes: ServedDish[];
  chefPositions?: ChefPositionMap;
}

const MAX_PERSISTED_ITEMS = 50;
const THEME_ID_RE = /^[a-z0-9_-]{1,32}$/;
const SLOT_KEY_RE = /^(korean|western|mexican|southeast|chinese|japanese|pass):\d{1,2}$/;
const REV_RE = /^[a-f0-9]{8,40}$/;
let lastSavedSignature = '';

function sanitizeChefPositions(raw: unknown): ChefPositionMap {
  const out: ChefPositionMap = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [themeId, slots] of Object.entries(raw as Record<string, unknown>)) {
    if (!THEME_ID_RE.test(themeId) || !slots || typeof slots !== 'object') continue;
    const cleanSlots: Record<string, { x: number; y: number; rev?: string }> = {};
    for (const [slotKey, pos] of Object.entries(slots as Record<string, unknown>)) {
      if (!SLOT_KEY_RE.test(slotKey) || !pos || typeof pos !== 'object') continue;
      const p = pos as { x?: unknown; y?: unknown; rev?: unknown };
      if (typeof p.x !== 'number' || typeof p.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      cleanSlots[slotKey] = {
        x: Math.round(Math.min(0.97, Math.max(0.03, p.x)) * 10000) / 10000,
        y: Math.round(Math.min(0.97, Math.max(0.03, p.y)) * 10000) / 10000,
        ...(typeof p.rev === 'string' && REV_RE.test(p.rev) ? { rev: p.rev } : {}),
      };
    }
    if (Object.keys(cleanSlots).length > 0) out[themeId] = cleanSlots;
  }
  return out;
}

export function defaultStatePath(): string {
  return process.env.COZY_HARNESS_STATE_PATH ?? join(homedir(), '.cozy-harness', 'state.json');
}

export function loadPersistedState(filePath = defaultStatePath()): {
  orders: OrderTicket[];
  servedDishes: ServedDish[];
  chefPositions: ChefPositionMap;
} {
  if (!filePath || filePath === ':memory:' || !existsSync(filePath)) {
    return { orders: [], servedDishes: [], chefPositions: {} };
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
    const chefPositions = sanitizeChefPositions(parsed.chefPositions);
    return { orders, servedDishes, chefPositions };
  } catch {
    return { orders: [], servedDishes: [], chefPositions: {} };
  }
}

export function savePersistedState(
  data: { orders: OrderTicket[]; servedDishes: ServedDish[]; chefPositions?: ChefPositionMap },
  filePath = defaultStatePath(),
): void {
  if (!filePath || filePath === ':memory:') return;
  try {
    const orders = data.orders.filter((o) => !o.synthetic).slice(-MAX_PERSISTED_ITEMS);
    const servedDishes = data.servedDishes.filter((d) => !d.synthetic).slice(-MAX_PERSISTED_ITEMS);
    const chefPositions = sanitizeChefPositions(data.chefPositions);
    const signature = JSON.stringify({ filePath, orders, servedDishes, chefPositions });
    if (signature === lastSavedSignature) return;

    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    const payload: PersistedKitchenData = {
      version: 1,
      savedAt: Date.now(),
      orders,
      servedDishes,
      chefPositions,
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
