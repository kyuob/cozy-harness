import { describe, expect, test } from 'bun:test';
import { createBanterEngine } from '../src/shared/banter.ts';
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
});
