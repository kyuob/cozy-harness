import type { AgentProvider, ServedDish } from './types.ts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface Relationship {
  sharedDone: number;
  errorRescues: number;
  lastSeenAt: number;
}

interface DailyActivity {
  doneCount: number;
  filesCount: number;
  checksPassed: number;
}

interface Memory {
  version: 1;
  pairs: Record<string, Relationship>;
  daily: Record<string, DailyActivity>;
  lastRecapDate: string | null;
}

const KEY = 'cozy_harness_banter_memory';
const MAX_JSON_LENGTH = 8_192;
const providers: AgentProvider[] = ['antigravity', 'claude', 'codex', 'custom', 'gemini'];
const pairKeys = providers.flatMap((a, index) => providers.slice(index + 1).map((b) => pairKey(a, b)));

function pairKey(a: AgentProvider, b: AgentProvider): string {
  return [a, b].sort().join('+');
}

export function localDate(at: number): string {
  const date = new Date(at);
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function recentDates(at: number): string[] {
  const date = new Date(at);
  date.setHours(12, 0, 0, 0);
  return Array.from({ length: 7 }, () => {
    const day = localDate(date.getTime());
    date.setDate(date.getDate() - 1);
    return day;
  });
}

export function relationshipTier(pair?: Pick<Relationship, 'sharedDone' | 'errorRescues'>): 0 | 1 | 2 {
  const score = pair ? pair.sharedDone + pair.errorRescues * 2 : 0;
  return score >= 10 ? 2 : score >= 3 ? 1 : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function emptyMemory(): Memory {
  return { version: 1, pairs: {}, daily: {}, lastRecapDate: null };
}

function decode(raw: string | null, dates: string[]): Memory {
  const memory = emptyMemory();
  if (!raw || raw.length > MAX_JSON_LENGTH) return memory;
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || value.version !== 1) return memory;

  if (isRecord(value.pairs)) {
    for (const key of pairKeys) {
      const entry = value.pairs[key];
      if (!isRecord(entry)) continue;
      const { sharedDone, errorRescues, lastSeenAt } = entry;
      if (isCount(sharedDone) && isCount(errorRescues) && isCount(lastSeenAt)) {
        memory.pairs[key] = { sharedDone, errorRescues, lastSeenAt };
      }
    }
  }
  if (isRecord(value.daily)) {
    for (const date of dates) {
      const entry = value.daily[date];
      if (!isRecord(entry)) continue;
      const { doneCount, filesCount, checksPassed } = entry;
      if (isCount(doneCount) && isCount(filesCount) && isCount(checksPassed)) {
        memory.daily[date] = { doneCount, filesCount, checksPassed };
      }
    }
  }
  if (typeof value.lastRecapDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.lastRecapDate)) {
    memory.lastRecapDate = value.lastRecapDate;
  }
  return memory;
}

export function createBanterMemoryStore({ storage, now = Date.now }: { storage?: StorageLike; now?: () => number } = {}) {
  let memory = emptyMemory();

  function read(at: number): Memory {
    const dates = recentDates(at);
    let raw: string | null;
    try { raw = storage ? storage.getItem(KEY) : JSON.stringify(memory); } catch {
      storage = undefined;
      raw = JSON.stringify(memory);
    }
    try { return memory = decode(raw, dates); } catch { return memory = emptyMemory(); }
  }

  function save(): void {
    try { storage?.setItem(KEY, JSON.stringify(memory)); } catch { storage = undefined; }
  }

  return {
    getPair(a: AgentProvider, b: AgentProvider, at = now()): Relationship | undefined {
      return read(at).pairs[pairKey(a, b)];
    },

    recordPair(a: AgentProvider, b: AgentProvider, sharedDone: boolean, errorRescue: boolean, at = now()): void {
      if (a === b || (!sharedDone && !errorRescue)) return;
      const { pairs } = read(at);
      const key = pairKey(a, b);
      const pair = pairs[key] ?? { sharedDone: 0, errorRescues: 0, lastSeenAt: 0 };
      pairs[key] = {
        sharedDone: Math.min(Number.MAX_SAFE_INTEGER, pair.sharedDone + Number(sharedDone)),
        errorRescues: Math.min(Number.MAX_SAFE_INTEGER, pair.errorRescues + Number(errorRescue)),
        lastSeenAt: Math.max(at, pair.lastSeenAt),
      };
      save();
    },

    recordDish(dish: ServedDish, at = now()): void {
      const date = localDate(dish.completedAt);
      if (dish.synthetic || !recentDates(at).includes(date)) return;
      const { daily } = read(at);
      const activity = daily[date] ?? { doneCount: 0, filesCount: 0, checksPassed: 0 };
      daily[date] = {
        doneCount: Math.min(Number.MAX_SAFE_INTEGER, activity.doneCount + 1),
        filesCount: Math.min(Number.MAX_SAFE_INTEGER, activity.filesCount + (dish.changedFiles?.length ?? 0)),
        checksPassed: Math.min(Number.MAX_SAFE_INTEGER,
          activity.checksPassed + (dish.checks?.filter((check) => check.status === 'passed').length ?? 0)),
      };
      save();
    },

    takeRecap(at = now()): { date: string; activity: DailyActivity } | undefined {
      const [today, ...previousDates] = recentDates(at);
      const current = read(at);
      if (current.lastRecapDate === today) return;
      const date = previousDates.find((day) => current.daily[day]?.doneCount > 0);
      if (!date) return;
      current.lastRecapDate = today!;
      save();
      return { date, activity: current.daily[date]! };
    },
  };
}

export type BanterMemoryStore = ReturnType<typeof createBanterMemoryStore>;
