import { describe, expect, test } from 'bun:test';
import { createBanterEngine } from '../src/shared/banter.ts';
import { createBanterMemoryStore, localDate, relationshipTier, type StorageLike } from '../src/shared/banter-memory.ts';
import type { AgentChefSlot, KitchenSnapshot, ServedDish } from '../src/shared/types.ts';

function chef(id: string, state: AgentChefSlot['state'] = 'idle', extra: Partial<AgentChefSlot> = {}): AgentChefSlot {
  return {
    id, name: id, provider: 'custom', species: 'cat', furColor: 0, accentColor: 0, apronColor: 0,
    station: 'korean', spotIndex: 0, parentId: null, state, cookingAction: 'rest', currentTool: null,
    summary: '', cwd: '/kitchen', runningMs: 0, stateStartedAt: 0, lastEventAt: 0, ...extra,
  };
}

function dish(id: string, chefId: string, extra: Partial<ServedDish> = {}): ServedDish {
  return {
    id, chefId, chefName: chefId, provider: 'custom', station: 'korean', dishTitle: '', summary: '',
    completedAt: 0, runningMs: 0, tableSlot: 0, ...extra,
  };
}

function kitchen(chefs: AgentChefSlot[], servedDishes: ServedDish[] = [], mode: KitchenSnapshot['mode'] = 'live'): KitchenSnapshot {
  return {
    mode, now: 0, chefs, servedDishes, orders: [], events: [],
    stats: { activeCount: chefs.length, cookingCount: 0, waitingCount: 0, orderCount: 0, servedCount: servedDishes.length,
      liveCount: chefs.filter((chef) => !chef.synthetic).length, demoCount: chefs.filter((chef) => chef.synthetic).length },
  };
}

const memoryKey = 'cozy_harness_banter_memory';

function memoryStorage(raw?: string): StorageLike {
  const values = new Map(raw === undefined ? [] : [[memoryKey, raw]]);
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
}

describe('banter', () => {
  test('speaks for idle/done to working and ignores tool-end bounces', () => {
    const engine = createBanterEngine({ random: () => 0 });
    expect(engine.onSnapshot(kitchen([chef('A', 'working')]), 0)).toEqual([]);
    expect(engine.onSnapshot(kitchen([chef('A')]), 1)).toEqual([]);
    expect(engine.onSnapshot(kitchen([chef('A', 'working')]), 2)[0]?.trigger).toBe('work_start');
    expect(engine.onSnapshot(kitchen([chef('A', 'thinking', { stateStartedAt: 20_000 })]), 20_000)).toEqual([]);
    expect(engine.onSnapshot(kitchen([chef('A', 'working')]), 21_000)).toEqual([]);
    expect(engine.onSnapshot(kitchen([chef('A', 'done')]), 22_000)[0]?.trigger).toBe('done');
    expect(engine.onSnapshot(kitchen([chef('A', 'working')]), 38_000)[0]?.trigger).toBe('work_start');
  });

  test('combines state and dish completions, with evidence and an eight-second duplicate window', () => {
    const engine = createBanterEngine({ random: () => 0 });
    const a = chef('A', 'working');
    const b = chef('B');
    const c = chef('C');
    const historical = dish('old', 'A', { changedFiles: ['old.ts'] });
    const state = kitchen([a, b, c], [historical]);
    expect(engine.onSnapshot(state, 0, 'en')).toEqual([]);

    const completed = chef('A', 'done');
    const fresh = dish('hook', 'A', { checks: [{ name: 'test', status: 'passed' }, { name: 'build', status: 'failed' }] });
    const done = kitchen([completed, b, c], [fresh, historical]);
    expect(engine.onSnapshot(done, 10, 'en')).toEqual([
      { chefId: 'A', trigger: 'done_evidence', text: 'Passed 1 check. Ready to serve!', expiresAt: 5_210 },
    ]);
    expect(engine.tick(4_510, 'en').map(({ trigger }) => trigger)).toEqual(['done_evidence', 'peer_react_done']);

    const duplicate = kitchen([completed, b, c], [dish('watcher', 'A'), fresh, historical]);
    engine.onSnapshot(duplicate, 8_009, 'en');
    expect(engine.tick(10_000)).toEqual([]);
    expect(engine.onSnapshot(duplicate, 17_000, 'en')).toEqual([]);
    const later = dish('new-turn', 'A', { changedFiles: ['new.ts', 'new.css'] });
    expect(engine.onSnapshot(kitchen([a, b, c], [later]), 17_001, 'en')[0]?.text).toBe('Tidied up 2 files!');
    expect(state.servedDishes).toEqual([historical]);
    expect(state.chefs[0]?.state).toBe('working');
  });

  test('a dish with failed and stale checks alone gets a plain completion', () => {
    const engine = createBanterEngine({ random: () => 0 });
    const a = chef('A', 'working');
    engine.onSnapshot(kitchen([a]), 0);
    const result = dish('1', 'A', { checks: [{ name: 'test', status: 'failed' }, { name: 'build', status: 'stale' }] });
    expect(engine.onSnapshot(kitchen([a], [result]), 1)[0]?.trigger).toBe('done');
  });

  test('checks ongoing thinking on the timer and speaks once per stateStartedAt', () => {
    let time = 1_000;
    const engine = createBanterEngine({ now: () => time, random: () => 0 });
    const thinking = chef('A', 'thinking', { stateStartedAt: time });
    expect(engine.onSnapshot(kitchen([thinking]))).toEqual([]);
    time = 25_999;
    expect(engine.tick()).toEqual([]);
    time = 26_000;
    expect(engine.tick()[0]).toMatchObject({ trigger: 'long_think', expiresAt: 31_200 });
    time = 58_000;
    expect(engine.onSnapshot(kitchen([thinking]))).toEqual([]);
    expect(engine.onSnapshot(kitchen([chef('A', 'thinking', { stateStartedAt: 32_000 })]))[0]?.trigger).toBe('long_think');
  });

  test('live approval clears ambient bubbles, suppresses chatter, and prompts once', () => {
    const engine = createBanterEngine({ random: () => 0 });
    const a = chef('A');
    const b = chef('B');
    const c = chef('C');
    engine.onSnapshot(kitchen([a, b, c]), 0);
    const working = chef('A', 'working');
    expect(engine.onSnapshot(kitchen([working, b, c]), 1)[0]?.trigger).toBe('work_start');
    const waiting = chef('B', 'requires_action');
    const error = chef('C', 'error');
    expect(engine.onSnapshot(kitchen([working, waiting, error]), 2)).toEqual([]);
    expect(engine.tick(4_501, 'en')).toEqual([
      { chefId: 'B', trigger: 'requires_action', text: 'May I go ahead? Please check when you can.', expiresAt: 12_001 },
    ]);
    expect(engine.onSnapshot(kitchen([working, waiting, c]), 12_001)).toEqual([]);
    expect(engine.tick(40_000)).toEqual([]);
    expect(engine.onSnapshot(kitchen([working, b, error]), 40_001)[0]?.trigger).toBe('error');
  });

  test('error peers react once after the delay and cooldown in the same live workspace', () => {
    const engine = createBanterEngine({ random: () => 0 });
    const outsider = chef('X', 'idle', { cwd: '/other' });
    const peer = chef('B');
    const synthetic = chef('demo', 'idle', { synthetic: true });
    engine.onSnapshot(kitchen([chef('A'), outsider, peer, synthetic]), 0);
    const error = chef('A', 'error');
    expect(engine.onSnapshot(kitchen([error, outsider, peer, synthetic]), 10)[0]?.trigger).toBe('error');
    expect(engine.tick(1_409)).toHaveLength(1);
    expect(engine.tick(7_209)).toEqual([]);
    expect(engine.tick(7_210, 'en')).toEqual([
      { chefId: 'B', trigger: 'peer_react_error', text: "Take a breath, A. You've got this.", expiresAt: 12_410 },
    ]);
    expect(engine.tick(30_000)).toEqual([]);
  });

  test('a peer can speak at 1400 ms when the primary completion hits its chef cooldown', () => {
    const engine = createBanterEngine({ random: () => 0 });
    const peer = chef('B', 'idle', { cwd: '/other', synthetic: true });
    const demo = (state: AgentChefSlot['state']) => kitchen([chef('A', state, { synthetic: true }), peer], [], 'demo');
    engine.onSnapshot(demo('idle'), 0);
    expect(engine.onSnapshot(demo('working'), 1)[0]?.trigger).toBe('work_start');
    expect(engine.onSnapshot(demo('done'), 10_000)).toEqual([]);
    expect(engine.tick(11_399)).toEqual([]);
    expect(engine.tick(11_400)[0]).toMatchObject({ trigger: 'peer_react_done', chefId: 'B' });
  });

  test('busy demo kitchen scales global and per-chef cooldowns, and favors errors over starts', () => {
    const engine = createBanterEngine({ random: () => 0 });
    const demo = (a: AgentChefSlot['state'], b: AgentChefSlot['state'], c: AgentChefSlot['state']) =>
      kitchen([chef('A', a), chef('B', b), chef('C', c), chef('D')].map((chef) => ({ ...chef, synthetic: true })), [], 'demo');
    engine.onSnapshot(demo('idle', 'idle', 'idle'), 0);
    expect(engine.onSnapshot(demo('working', 'idle', 'idle'), 1)[0]?.chefId).toBe('A');
    expect(engine.onSnapshot(demo('idle', 'error', 'idle'), 11_200)).toEqual([]);
    expect(engine.onSnapshot(demo('idle', 'error', 'working'), 11_201)[0]).toMatchObject({ chefId: 'B', trigger: 'error' });
    expect(engine.tick(22_401)[0]?.trigger).toBe('peer_react_error');
    expect(engine.onSnapshot(demo('working', 'error', 'idle'), 35_200)).toEqual([]);
    engine.onSnapshot(demo('idle', 'error', 'idle'), 35_200);
    expect(engine.onSnapshot(demo('working', 'error', 'idle'), 35_201)[0]).toMatchObject({ chefId: 'A', trigger: 'work_start' });
  });

  test('mixed snapshots keep synthetic chefs out of the live cast', () => {
    const engine = createBanterEngine({ random: () => 0 });
    const a = chef('A');
    const demo = chef('Demo', 'idle', { synthetic: true });
    engine.onSnapshot(kitchen([demo, a], [], 'demo'), 0);
    const noisy = { ...demo, state: 'requires_action' as const };
    expect(engine.onSnapshot(kitchen([noisy, chef('A', 'working')], [], 'demo'), 1)[0]?.chefId).toBe('A');
    expect(engine.onSnapshot(kitchen([noisy, a]), 23_000)).toEqual([]);
  });

  test('localized variants use provider flavor and omit missing or oversized interpolations', () => {
    for (const lang of ['ko', 'en'] as const) {
      const plain = createBanterEngine({ random: () => 0.99 });
      plain.onSnapshot(kitchen([chef('A')]), 0, lang);
      expect(plain.onSnapshot(kitchen([chef('A', 'working')]), 1, lang)[0]?.text)
        .toBe(lang === 'ko' ? '앞치마 매고 시작!' : "Apron on. Let's get cooking!");
    }
    const engine = createBanterEngine({ random: () => 0.99 });
    engine.onSnapshot(kitchen([chef('A'), chef('B'), chef('C')]), 0, 'en');
    const a = chef('A', 'working', { currentTool: 'x'.repeat(100) });
    expect(engine.onSnapshot(kitchen([a, chef('B'), chef('C')]), 1, 'en')[0]?.text).toBe("Apron on. Let's get cooking!");
    const b = chef('B', 'working', { currentTool: '<tool>' });
    expect(engine.onSnapshot(kitchen([a, b, chef('C')]), 4_501, 'en').at(-1)?.text).toBe('<tool> is ready to go!');
    const c = chef('C', 'working', { provider: 'codex' });
    expect(engine.onSnapshot(kitchen([a, b, c]), 9_001, 'en').at(-1)?.text).toBe("Board's ready. Time to chop!");
  });

  test('live completion reactions progress through all three relationship tiers', () => {
    const storage = memoryStorage();
    const memory = createBanterMemoryStore({ storage });
    const engine = createBanterEngine({ memory, random: () => 0 });
    const a = chef('A', 'thinking', { provider: 'claude' });
    const b = chef('B', 'delegating', { provider: 'codex' });
    for (let count = 1; count <= 10; count++) {
      const start = count * 30_000;
      // An idle peer earns credit by reacting. An active peer already has credit.
      const peer = count === 3 ? { ...b, state: 'idle' as const } : b;
      engine.onSnapshot(kitchen([{ ...a, stateStartedAt: start }, peer]), start);
      const done = kitchen([{ ...a, state: 'done' }, peer]);
      expect(engine.onSnapshot(done, start + 1)[0]?.trigger).toBe('done');
      expect(memory.getPair('codex', 'claude', start + 1)?.sharedDone ?? 0).toBe(count === 3 ? 2 : count);
      expect(engine.tick(start + 4_501).at(-1)).toMatchObject({
        chefId: 'B', trigger: count < 3 ? 'peer_react_done' : count < 10 ? 'peer_react_done_t1' : 'peer_react_done_t2',
      });
      engine.onSnapshot(done, start + 6_000);
      expect(memory.getPair('claude', 'codex', start + 6_000)?.sharedDone).toBe(count);
    }
    expect(Object.keys(JSON.parse(storage.getItem(memoryKey)!).pairs)).toEqual(['claude+codex']);
    expect(relationshipTier(createBanterMemoryStore({ storage }).getPair('codex', 'claude'))).toBe(2);
  });

  test('a recent error in the same workspace produces a rescue reaction and pair credit', () => {
    const memory = createBanterMemoryStore();
    const engine = createBanterEngine({ memory, random: () => 0 });
    const a = chef('A', 'thinking', { provider: 'claude' });
    const b = chef('B', 'working', { provider: 'codex' });
    const outsider = chef('X', 'thinking', { provider: 'gemini', cwd: '/other' });
    engine.onSnapshot(kitchen([a, b, outsider]), 0);
    const errored = { ...a, state: 'error' as const };
    engine.onSnapshot(kitchen([errored, b, { ...outsider, state: 'error' }]), 1);
    engine.onSnapshot(kitchen([errored, { ...b, state: 'done' }]), 26_000);
    expect(memory.getPair('claude', 'codex', 26_000)).toEqual({ sharedDone: 0, errorRescues: 1, lastSeenAt: 26_000 });
    expect(engine.tick(30_500, 'en').at(-1)).toMatchObject({ chefId: 'A', trigger: 'peer_react_rescue', text: 'Nice save on that error!' });
    expect(memory.getPair('gemini', 'codex', 30_500)).toBeUndefined();
    engine.onSnapshot(kitchen([errored, b]), 601_000);
    engine.onSnapshot(kitchen([errored, { ...b, state: 'done' }]), 601_002);
    expect(engine.tick(605_502).some(({ trigger }) => trigger === 'peer_react_rescue')).toBe(false);
    expect(memory.getPair('claude', 'codex', 605_502)).toMatchObject({ sharedDone: 1, errorRescues: 1 });
  });

  test('demo snapshots and synthetic dishes leave persisted live stats alone', () => {
    const storage = memoryStorage();
    const memory = createBanterMemoryStore({ storage });
    const engine = createBanterEngine({ memory, random: () => 0 });
    const at = new Date(2026, 11, 15, 12).getTime();
    const a = chef('A', 'working', { provider: 'claude' });
    const b = chef('B', 'working', { provider: 'codex' });
    memory.recordDish(dish('live', 'A', { completedAt: at }), at);
    memory.recordPair('claude', 'codex', true, false, at);
    const saved = storage.getItem(memoryKey);

    engine.onSnapshot(kitchen([a, b], [], 'demo'), at);
    engine.onSnapshot(kitchen([{ ...a, state: 'done' }, b], [dish('mixed', 'A', { completedAt: at })], 'demo'), at + 1);
    engine.tick(at + 7_001);
    const demoA = { ...a, synthetic: true };
    const demoB = { ...b, synthetic: true };
    const demoDish = dish('demo', 'A', { completedAt: at, synthetic: true });
    engine.onSnapshot(kitchen([demoA, demoB], [], 'demo'), at + 30_000);
    engine.onSnapshot(kitchen([{ ...demoA, state: 'done' }, demoB], [demoDish], 'demo'), at + 30_001);
    engine.tick(at + 37_001);
    engine.onSnapshot(kitchen([a, b]), at + 70_000);
    engine.onSnapshot(kitchen([a, b], [demoDish]), at + 70_001);
    expect(storage.getItem(memoryKey)).toBe(saved);
  });

  test('recaps the latest prior live activity once per local day after approval clears', () => {
    const storage = memoryStorage();
    let time = new Date(2026, 11, 14, 23, 59).getTime();
    const now = () => time;
    const memory = createBanterMemoryStore({ storage, now });
    const engine = createBanterEngine({ memory, now, random: () => 0 });
    const a = chef('A', 'working');
    const b = chef('B');
    const old = dish('old', 'A', { completedAt: time });
    const fresh = dish('fresh', 'A', {
      completedAt: time, changedFiles: ['a.ts', 'b.ts'],
      checks: [{ name: 'build', status: 'passed' }, { name: 'test', status: 'failed' }],
    });
    expect(engine.onSnapshot(kitchen([a, b], [old]))).toEqual([]);
    const active = kitchen([a, b], [fresh, old]);
    engine.onSnapshot(active);
    engine.onSnapshot(active);
    expect(JSON.parse(storage.getItem(memoryKey)!).daily[localDate(time)])
      .toEqual({ doneCount: 1, filesCount: 2, checksPassed: 1 });

    time = new Date(2026, 11, 16, 0, 1).getTime();
    expect(engine.onSnapshot(kitchen([a, b], [], 'demo'))).toEqual([]);
    expect(engine.onSnapshot(kitchen([a, { ...b, state: 'requires_action' }]))[0]?.trigger).toBe('requires_action');
    expect(JSON.parse(storage.getItem(memoryKey)!).lastRecapDate).toBeNull();
    expect(engine.onSnapshot(active, time, 'en')).toEqual([
      { chefId: 'A', trigger: 'daily_recap_lead', text: 'Last time: 1 done, 2 files! ☕', expiresAt: time + 5_200 },
    ]);
    expect(engine.tick(time + 1_599).map(({ trigger }) => trigger)).toEqual(['daily_recap_lead']);
    expect(engine.tick(time + 1_600).map(({ chefId, trigger }) => [chefId, trigger]))
      .toEqual([['A', 'daily_recap_lead'], ['B', 'daily_recap_reply']]);
    expect(JSON.parse(storage.getItem(memoryKey)!).lastRecapDate).toBe(localDate(time));
    expect(engine.onSnapshot(active, time + 10_000)).toEqual([]);
    const reopened = createBanterEngine({ memory: createBanterMemoryStore({ storage, now }), now });
    expect(reopened.onSnapshot(active)).toEqual([]);

    time = new Date(2026, 11, 17, 0, 1).getTime();
    expect(reopened.onSnapshot(kitchen([a]))[0]?.trigger).toBe('daily_recap_lead');
    expect(reopened.tick(time + 1_600).map(({ trigger }) => trigger)).toEqual(['daily_recap_lead']);
  });

  test('suppresses a pending recap reply when a live chef requests approval', () => {
    const time = new Date(2026, 11, 15).getTime();
    const memory = createBanterMemoryStore({ now: () => time });
    memory.recordDish(dish('yesterday', 'A', { completedAt: time - 1 }));
    const engine = createBanterEngine({ memory, now: () => time });
    const a = chef('A');
    const b = chef('B');
    const working = { ...a, state: 'working' as const };
    engine.onSnapshot(kitchen([a, b]), time - 2_000);
    expect(engine.onSnapshot(kitchen([working, b]), time - 1_000)[0]?.trigger).toBe('work_start');
    expect(engine.onSnapshot(kitchen([working, b])).map(({ trigger }) => trigger)).toEqual(['daily_recap_lead']);
    expect(engine.onSnapshot(kitchen([a, { ...b, state: 'requires_action' }]), time + 1_000)).toEqual([]);
    expect(engine.onSnapshot(kitchen([a, b]), time + 1_600)).toEqual([]);
  });

  test('invalid, oversized, and unavailable storage starts with usable empty memory', () => {
    const at = new Date(2026, 11, 15, 12).getTime();
    const validPair = { sharedDone: 10, errorRescues: 0, lastSeenAt: at };
    const oversized = JSON.stringify({ version: 1, pairs: { 'claude+codex': validPair }, padding: 'x'.repeat(9_000) });
    const malformed = JSON.stringify({ version: 1, pairs: { 'claude+codex': { ...validPair, sharedDone: -1 } }, daily: [] });
    const unavailable = { getItem: () => { throw new Error('private'); }, setItem: () => { throw new Error('private'); } };
    for (const storage of [memoryStorage('{ broken'), memoryStorage(oversized), memoryStorage(malformed), unavailable]) {
      const memory = createBanterMemoryStore({ storage, now: () => at });
      expect(memory.getPair('claude', 'codex')).toBeUndefined();
      expect(memory.takeRecap()).toBeUndefined();
      memory.recordPair('claude', 'codex', true, false);
      expect(memory.getPair('codex', 'claude')?.sharedDone).toBe(1);
    }
  });

  test('keeps daily totals for the current date and six earlier local calendar dates', () => {
    const storage = memoryStorage();
    let time = new Date(2026, 10, 1, 12).getTime();
    const memory = createBanterMemoryStore({ storage, now: () => time });
    for (let day = 1; day <= 8; day++) {
      time = new Date(2026, 10, day, 12).getTime();
      memory.recordDish(dish(String(day), 'A', { completedAt: time }));
    }
    const { daily } = JSON.parse(storage.getItem(memoryKey)!);
    expect(Object.keys(daily)).toHaveLength(7);
    expect(daily['2026-11-01']).toBeUndefined();
    expect(daily['2026-11-02'].doneCount).toBe(1);
    expect(daily['2026-11-08'].doneCount).toBe(1);
    expect(memory.takeRecap()?.date).toBe('2026-11-07');
  });
});
