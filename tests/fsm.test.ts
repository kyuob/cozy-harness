import { describe, expect, test } from 'bun:test';
import { unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KitchenHarnessState, classifyToolToCookingAction } from '../src/server/fsm.ts';
import { loadPersistedState, savePersistedState } from '../src/server/persistence.ts';
import { DemoKitchenSimulator, decodeTranscriptLine } from '../src/server/sources.ts';
import { STATIONS } from '../src/shared/types.ts';
import type { AgentProvider, CookingAction, CuisineStationId, HarnessHookEvent } from '../src/shared/types.ts';

describe('KitchenHarnessState', () => {
  test('moves a chef through a session, approval, completion, and recovery', () => {
    const kitchen = new KitchenHarnessState();
    const sessionId = 'lifecycle';

    expect(kitchen.applyEvent({
      sessionId, kind: 'session_start', timestamp: 1000,
      provider: 'claude', name: 'Ruby', cwd: '/first', parentId: 'lead-chef',
    })).toMatchObject({
      id: sessionId, name: 'Ruby', provider: 'claude', cwd: '/first', parentId: 'lead-chef',
      state: 'idle', cookingAction: 'rest', currentTool: null, stateStartedAt: 1000, lastEventAt: 1000,
    });
    expect(kitchen.applyEvent({
      sessionId, kind: 'turn_start', timestamp: 1100, cwd: '/second', parentId: null,
    })).toMatchObject({
      cwd: '/second', parentId: null, state: 'thinking', cookingAction: 'prep', currentTool: null,
      stateStartedAt: 1100, lastEventAt: 1100,
    });
    expect(kitchen.applyEvent({
      sessionId, kind: 'tool_start', toolName: 'apply_patch', timestamp: 1200,
    })).toMatchObject({ state: 'working', cookingAction: 'sear', currentTool: 'apply_patch', summary: 'Using apply_patch' });
    expect(kitchen.applyEvent({
      sessionId, kind: 'requires_action', summary: 'Approve the patch', timestamp: 1300,
    })).toMatchObject({ state: 'requires_action', cookingAction: 'rest', currentTool: 'apply_patch', summary: 'Approve the patch' });
    expect(kitchen.applyEvent({ sessionId, kind: 'tool_end', timestamp: 1400 })).toMatchObject({
      state: 'thinking', cookingAction: 'taste', currentTool: null,
    });
    expect(kitchen.applyEvent({ sessionId, kind: 'delegate', timestamp: 1500 })).toMatchObject({
      state: 'delegating', cookingAction: 'expedite', currentTool: 'subagent',
    });
    expect(kitchen.applyEvent({ sessionId, kind: 'turn_end', timestamp: 1600 })).toMatchObject({
      state: 'done', cookingAction: 'plate', currentTool: null,
    });
    expect(kitchen.applyEvent({
      sessionId, kind: 'error', toolName: 'shell_command', summary: 'Command failed', timestamp: 1700,
    })).toMatchObject({ state: 'error', cookingAction: 'rest', currentTool: 'shell_command', summary: 'Command failed' });
    expect(kitchen.applyEvent({
      sessionId, kind: 'tool_start', toolName: 'spawn_agent', timestamp: 1800,
    })).toMatchObject({ state: 'delegating', cookingAction: 'expedite', currentTool: 'spawn_agent' });

    const { chefs, events } = kitchen.snapshot(1800);
    expect(chefs).toHaveLength(1);
    expect(events.map((event) => event.state)).toEqual([
      'delegating', 'error', 'done', 'delegating', 'requires_action', 'working', 'thinking', 'idle',
    ]);
    expect(events[0]).toMatchObject({
      chefId: sessionId, chefName: 'Ruby', provider: 'claude', timestamp: 1800, message: 'Using spawn_agent',
    });

    expect(kitchen.applyEvent({ sessionId, kind: 'session_end', timestamp: 1900 })).toBeNull();
    expect(kitchen.applyEvent({ sessionId: 'unknown', kind: 'session_end', timestamp: 1950 })).toBeNull();
    expect(kitchen.snapshot(1950).chefs).toEqual([]);
    expect(kitchen.hasLiveSessions()).toBe(false);
  });

  test('accumulates thinking, working, and delegating time across transitions', () => {
    const kitchen = new KitchenHarnessState();
    const sessionId = 'timer';

    kitchen.applyEvent({ sessionId, kind: 'session_start', timestamp: 1000 });
    expect(kitchen.applyEvent({ sessionId, kind: 'turn_start', timestamp: 1100 })?.runningMs).toBe(0);
    expect(kitchen.applyEvent({ sessionId, kind: 'tool_start', timestamp: 1350 })?.runningMs).toBe(250);
    expect(kitchen.applyEvent({ sessionId, kind: 'tool_end', timestamp: 1650 })?.runningMs).toBe(550);
    expect(kitchen.applyEvent({ sessionId, kind: 'delegate', timestamp: 1750 })?.runningMs).toBe(650);
    expect(kitchen.applyEvent({ sessionId, kind: 'requires_action', timestamp: 2050 })?.runningMs).toBe(950);
    expect(kitchen.applyEvent({ sessionId, kind: 'turn_end', timestamp: 2550 })?.runningMs).toBe(950);
    expect(kitchen.applyEvent({ sessionId, kind: 'error', timestamp: 2650 })?.runningMs).toBe(950);
    expect(kitchen.applyEvent({ sessionId, kind: 'turn_start', timestamp: 2750 })?.runningMs).toBe(950);
    expect(kitchen.applyEvent({ sessionId, kind: 'tool_start', timestamp: 2950 })?.runningMs).toBe(1150);
  });

  test('clamps a negative elapsed interval when events arrive out of order', () => {
    const kitchen = new KitchenHarnessState();
    const sessionId = 'out-of-order';

    kitchen.applyEvent({ sessionId, kind: 'turn_start', timestamp: 1000 });
    kitchen.applyEvent({ sessionId, kind: 'tool_start', timestamp: 1100 });
    expect(kitchen.applyEvent({ sessionId, kind: 'tool_end', timestamp: 1050 })).toMatchObject({
      state: 'thinking', runningMs: 100,
    });
  });

  test('weights station selection for an empty kitchen', () => {
    const sampleSize = 1300;
    const counts: Record<CuisineStationId, number> = {
      korean: 0, western: 0, mexican: 0, southeast: 0, chinese: 0, japanese: 0, pass: 0,
    };

    for (let index = 0; index < sampleSize; index++) {
      const kitchen = new KitchenHarnessState();
      const chef = kitchen.applyEvent({ sessionId: `session-${index}`, kind: 'session_start', timestamp: 1000 })!;
      counts[chef.station]++;
    }

    const expectedWeights: Record<CuisineStationId, number> = {
      korean: 3, western: 3, mexican: 2, southeast: 2, chinese: 1, japanese: 1, pass: 1,
    };
    for (const { id } of STATIONS) {
      expect(Math.abs(counts[id] / sampleSize - expectedWeights[id] / 13)).toBeLessThan(0.02);
    }
    expect(Math.min(counts.korean, counts.western)).toBeGreaterThan(Math.max(counts.mexican, counts.southeast));
    expect(Math.min(counts.mexican, counts.southeast)).toBeGreaterThan(Math.max(counts.chinese, counts.japanese));
  });

  test('honors the preferred station while spots are available and reuses a vacant spot', () => {
    const kitchen = new KitchenHarnessState();
    const first = kitchen.applyEvent({ sessionId: 'one', kind: 'session_start', station: 'chinese', timestamp: 1000 });
    const overflow = kitchen.applyEvent({ sessionId: 'two', kind: 'session_start', station: 'chinese', timestamp: 1000 });

    expect(first).toMatchObject({ station: 'chinese', spotIndex: 0 });
    expect(overflow?.station).not.toBe('chinese');
    kitchen.applyEvent({ sessionId: 'one', kind: 'session_end', timestamp: 1100 });
    expect(kitchen.applyEvent({
      sessionId: 'three', kind: 'session_start', station: 'chinese', timestamp: 1200,
    })).toMatchObject({ station: 'chinese', spotIndex: 0 });
  });

  test('assigns unique chef spots until the kitchen reaches capacity', () => {
    const kitchen = new KitchenHarnessState();
    const capacity = STATIONS.reduce((total, station) => total + station.chefSpots.length, 0);
    for (let index = 0; index < capacity; index++) {
      kitchen.applyEvent({ sessionId: `chef-${index}`, kind: 'session_start', timestamp: 1000 });
    }

    const { chefs } = kitchen.snapshot(1000);
    const assigned = chefs.map(({ station, spotIndex }) => `${station}:${spotIndex}`).sort();
    const available = STATIONS.flatMap(({ id, chefSpots }) => chefSpots.map((_, index) => `${id}:${index}`)).sort();
    expect(assigned).toEqual(available);
  });

  test('idles quiet working and thinking chefs after 45 seconds and keeps the elapsed time', () => {
    const kitchen = new KitchenHarnessState();
    const timestamp = 1000;
    kitchen.applyEvent({ sessionId: 'working', kind: 'tool_start', timestamp });
    kitchen.applyEvent({ sessionId: 'thinking', kind: 'turn_start', timestamp });
    kitchen.applyEvent({ sessionId: 'delegating', kind: 'delegate', timestamp });

    kitchen.sweepStale(timestamp + 45_000);
    expect(kitchen.snapshot(timestamp + 45_000).chefs.map((chef) => chef.state)).toEqual([
      'working', 'thinking', 'delegating',
    ]);

    kitchen.sweepStale(timestamp + 45_001);
    const [working, thinking, delegating] = kitchen.snapshot(timestamp + 45_001).chefs;
    const idleState = {
      state: 'idle', cookingAction: 'rest', runningMs: 45_001,
      stateStartedAt: timestamp + 45_001, lastEventAt: timestamp,
    };
    expect(working).toMatchObject(idleState);
    expect(thinking).toMatchObject(idleState);
    expect(delegating?.state).toBe('delegating');

    kitchen.sweepStale(timestamp + 60_000);
    expect(kitchen.snapshot(timestamp + 60_000).chefs[0]?.runningMs).toBe(45_001);
  });

  test('expires live slots past their configured age and keeps synthetic slots', () => {
    const kitchen = new KitchenHarnessState();
    kitchen.applyEvent({ sessionId: 'old', kind: 'session_start', timestamp: 1000 });
    kitchen.applyEvent({ sessionId: 'updated', kind: 'session_start', timestamp: 1000 });
    kitchen.applyEvent({ sessionId: 'updated', kind: 'turn_start', timestamp: 1200 });
    kitchen.applyEvent({ sessionId: 'demo', kind: 'tool_start', timestamp: 1000 }, true);

    kitchen.sweepStale(1500, 500);
    expect(kitchen.snapshot(1500).chefs.map((chef) => chef.id)).toEqual(['old', 'updated']);
    kitchen.sweepStale(1501, 500);
    expect(kitchen.snapshot(1501).chefs.map((chef) => chef.id)).toEqual(['updated']);

    kitchen.sweepStale(60_000);
    expect(kitchen.hasLiveSessions()).toBe(true);
    kitchen.sweepStale(1200 + 15 * 60_000);
    expect(kitchen.hasLiveSessions()).toBe(true);
    kitchen.sweepStale(1201 + 15 * 60_000);
    expect(kitchen.hasLiveSessions()).toBe(false);
    expect(kitchen.snapshot(1201 + 15 * 60_000).chefs).toEqual([]);
    kitchen.setMode('demo');
    expect(kitchen.snapshot(1201 + 15 * 60_000).chefs).toMatchObject([{ id: 'demo', state: 'working', runningMs: 0 }]);
  });

  test('filters chefs and statistics by mode while keeping the recent event log', () => {
    const kitchen = new KitchenHarnessState();
    kitchen.applyEvent({ sessionId: 'live-cooking', kind: 'tool_start', timestamp: 1000 });
    kitchen.applyEvent({ sessionId: 'live-waiting', kind: 'requires_action', timestamp: 1001 });
    kitchen.applyEvent({ sessionId: 'demo-thinking', kind: 'turn_start', timestamp: 1002 }, true);
    kitchen.applyEvent({ sessionId: 'demo-delegating', kind: 'delegate', timestamp: 1003 }, true);
    kitchen.applyEvent({ sessionId: 'demo-done', kind: 'turn_end', timestamp: 1004 }, true);

    expect(kitchen.getMode()).toBe('live');
    const initial = kitchen.snapshot(1100);
    expect(initial.mode).toBe('live');
    expect(initial.now).toBe(1100);
    expect(initial.chefs.map((chef) => chef.id)).toEqual(['live-cooking', 'live-waiting']);

    kitchen.setMode('live');
    const live = kitchen.snapshot(1200);
    expect(live.mode).toBe('live');
    expect(live.chefs.map((chef) => chef.id)).toEqual(['live-cooking', 'live-waiting']);
    expect(live.stats).toEqual({ activeCount: 2, cookingCount: 1, waitingCount: 1, orderCount: 1, servedCount: 0, liveCount: 2, demoCount: 0 });
    expect(live.events.every((e) => !e.synthetic)).toBe(true);

    kitchen.setMode('demo');
    const demo = kitchen.snapshot(1300);
    expect(demo.mode).toBe('demo');
    expect(demo.chefs.map((chef) => chef.id)).toEqual(['demo-thinking', 'demo-delegating', 'demo-done']);
    expect(demo.stats).toEqual({ activeCount: 3, cookingCount: 2, waitingCount: 0, orderCount: 0, servedCount: 1, liveCount: 0, demoCount: 3 });
    expect(demo.events.every((e) => !!e.synthetic)).toBe(true);
    expect(kitchen.hasLiveSessions()).toBe(true);

    kitchen.clearSynthetic();
    expect(kitchen.snapshot(1400).chefs).toEqual([]);
    kitchen.setMode('live');
    expect(kitchen.snapshot(1500).chefs.map((chef) => chef.id)).toEqual(['live-cooking', 'live-waiting']);
  });

  test('exposes the 20 newest log entries in reverse chronological order', () => {
    const kitchen = new KitchenHarnessState();
    for (let index = 0; index < 45; index++) {
      kitchen.applyEvent({ sessionId: 'busy', kind: 'session_start', timestamp: 1000 + index, summary: `Event ${index}` });
    }

    const { events } = kitchen.snapshot(1100);
    expect(events.map(({ id, message, timestamp }) => ({ id, message, timestamp }))).toEqual(
      Array.from({ length: 20 }, (_, index) => ({
        id: `ev_${45 - index}`, message: `Event ${44 - index}`, timestamp: 1044 - index,
      })),
    );
  });

  test('does not double-count runningMs across repeated events in the same active state', () => {
    const state = new KitchenHarnessState();
    state.applyEvent({ sessionId: 'no-double', provider: 'codex', kind: 'tool_start', toolName: 'edit_file', timestamp: 1000 });
    state.applyEvent({ sessionId: 'no-double', provider: 'codex', kind: 'tool_start', toolName: 'write_file', timestamp: 2000 });
    state.applyEvent({ sessionId: 'no-double', provider: 'codex', kind: 'tool_start', toolName: 'run_command', timestamp: 3500 });
    const done = state.applyEvent({ sessionId: 'no-double', provider: 'codex', kind: 'turn_end', timestamp: 5000 });
    expect(done?.runningMs).toBe(4000);
  });

  test('accumulates completed dishes on the central buffet table until acknowledged and manages orders', () => {
    const kitchen = new KitchenHarnessState();
    const ord = kitchen.addOrder('한우 불고기 추가', 'korean', false, 1000);
    kitchen.applyEvent({ sessionId: 'kr-1', station: 'korean', kind: 'tool_start', toolName: 'edit_file', timestamp: 1100 });
    kitchen.applyEvent({ sessionId: 'kr-1', station: 'korean', kind: 'turn_end', summary: '완성! 한우 불고기 ✨', timestamp: 2100 });
    kitchen.applyEvent({ sessionId: 'we-1', station: 'western', kind: 'turn_end', summary: '완성! 스테이크 ✨', timestamp: 2200 });

    const snap1 = kitchen.snapshot(2300);
    expect(snap1.orders).toHaveLength(1);
    expect(snap1.servedDishes).toHaveLength(2);
    expect(snap1.servedDishes.map((d) => d.dishTitle)).toEqual(['스테이크', '한우 불고기']);
    expect(new Set(snap1.servedDishes.map((d) => d.tableSlot)).size).toBe(2);

    const firstDishId = snap1.servedDishes[0]!.id;
    expect(kitchen.acknowledgeDish(firstDishId)).toBe(true);
    expect(kitchen.snapshot(2400).servedDishes).toHaveLength(1);
    expect(kitchen.acknowledgeAllDishes()).toBe(1);
    expect(kitchen.snapshot(2500).servedDishes).toHaveLength(0);

    expect(kitchen.removeOrder(ord.id)).toBe(true);
    expect(kitchen.snapshot(2600).orders).toHaveLength(0);
  });

  test('deduplicates back-to-back turn_end dishes, isolates live spots from demo chefs, and never evicts unacknowledged live dishes', () => {
    const kitchen = new KitchenHarnessState();
    // Fill korean spots with synthetic demo chefs
    for (let i = 0; i < 3; i++) {
      kitchen.applyEvent({ sessionId: `demo-kr-${i}`, station: 'korean', kind: 'tool_start', timestamp: 1000 + i }, true);
    }
    // Live chef requesting korean should still get spotIndex 0 (ignoring synthetic demo occupancy)
    const liveChef = kitchen.applyEvent({ sessionId: 'live-kr', station: 'korean', kind: 'tool_start', summary: '불고기 양념', timestamp: 2000 }, false);
    expect(liveChef?.station).toBe('korean');
    expect(liveChef?.spotIndex).toBe(0);

    // Back-to-back turn_end (e.g. Codex task_complete + Stop hook) creates only 1 dish
    kitchen.applyEvent({ sessionId: 'live-kr', kind: 'turn_end', timestamp: 3000 }, false);
    kitchen.applyEvent({ sessionId: 'live-kr', kind: 'turn_end', timestamp: 3500 }, false);
    const afterDup = kitchen.snapshot(3600).servedDishes.filter((d) => !d.synthetic);
    expect(afterDup).toHaveLength(1);
    expect(afterDup[0]?.dishTitle).toBe('불고기 양념');

    // Adding 11 more distinct unacknowledged live dishes must never silently evict earlier live dishes
    for (let i = 0; i < 11; i++) {
      kitchen.applyEvent({ sessionId: `live-extra-${i}`, kind: 'turn_end', summary: `요리 ${i}`, timestamp: 10_000 + i * 1000 }, false);
    }
    expect(kitchen.snapshot(30_000).servedDishes.filter((d) => !d.synthetic)).toHaveLength(12);
    expect(kitchen.sweepStale(30_000 + 20 * 60_000)).toBe(true);
  });

  test('supports followupDish, order-to-session cwd linking, subagent rollup, and disk persistence', () => {
    const kitchen = new KitchenHarnessState();
    kitchen.addOrder('API 리팩터링', 'western', false, 1000, { cwd: '/tmp/demo-repo' });
    expect(kitchen.snapshot(1000).orders).toHaveLength(1);

    kitchen.applyEvent({ sessionId: 'main-1', cwd: '/tmp/demo-repo', kind: 'turn_start', timestamp: 1100 }, false);
    expect(kitchen.snapshot(1100).orders).toHaveLength(0);

    kitchen.applyEvent({ sessionId: 'main-1', kind: 'tool_start', toolName: 'edit_file', timestamp: 1200 }, false);
    kitchen.applyEvent({ sessionId: 'sub-1', parentId: 'main-1', kind: 'turn_end', summary: '서브 완료', timestamp: 1500 }, false);
    expect(kitchen.snapshot(1500).servedDishes).toHaveLength(0);

    kitchen.applyEvent({ sessionId: 'main-1', kind: 'turn_end', timestamp: 2200 }, false);
    const dishes = kitchen.snapshot(2200).servedDishes;
    expect(dishes).toHaveLength(1);
    expect(dishes[0]?.dishTitle).toBe('API 리팩터링');
    expect(dishes[0]?.toolsUsed).toEqual(['edit_file']);

    const tmpFile = join(tmpdir(), `cozy-harness-test-${Date.now()}.json`);
    savePersistedState(kitchen.exportPersisted(), tmpFile);
    const loaded = loadPersistedState(tmpFile);
    expect(loaded.servedDishes).toHaveLength(1);
    expect(loaded.servedDishes[0]?.dishTitle).toBe('API 리팩터링');
    try { unlinkSync(tmpFile); } catch {}

    const follow = kitchen.followupDish(dishes[0]!.id, 2500);
    expect(follow?.title).toBe('후속: API 리팩터링');
    expect(follow?.cwd).toBe('/tmp/demo-repo');
    expect(kitchen.snapshot(2500).servedDishes).toHaveLength(0);
    expect(kitchen.snapshot(2500).orders).toHaveLength(1);
  });

  test('prevents ID collisions after restart hydration when demo seed and new live items are added, and logs dismissDish', () => {
    // 1. First server run saves ord_1 and dish_1
    const first = new KitchenHarnessState();
    first.addOrder('저장된 라이브 주문', 'korean', false, 1000, { cwd: '/tmp/repo-a/' });
    first.applyEvent({ sessionId: 'live-1', station: 'korean', cwd: '/tmp/repo-a', kind: 'turn_start', timestamp: 1100 }, false);
    first.applyEvent({ sessionId: 'live-1', station: 'korean', kind: 'turn_end', summary: '라이브 완료 1', timestamp: 2000 }, false);
    first.addOrder('유지될 라이브 주문', 'western', false, 2100);
    const persisted = first.exportPersisted();
    expect(persisted.orders).toHaveLength(1);
    expect(persisted.servedDishes).toHaveLength(1);

    // 2. Restarted server hydrates from disk, THEN runs synthetic demo seed + new live items
    const restarted = new KitchenHarnessState();
    restarted.hydrate(persisted);
    restarted.addOrder('데모 주문', 'korean', true, 3000);
    restarted.applyEvent({ sessionId: 'demo-1', station: 'western', kind: 'turn_end', summary: '데모 요리', timestamp: 3100 }, true);
    restarted.applyEvent({ sessionId: 'live-2', station: 'mexican', kind: 'turn_end', summary: '라이브 완료 2', timestamp: 3200 }, false);

    const afterRestart = restarted.exportPersisted();
    expect(afterRestart.orders.map((o) => o.title)).toEqual(['유지될 라이브 주문']);
    expect(afterRestart.servedDishes.map((d) => d.dishTitle)).toEqual(['라이브 완료 1', '라이브 완료 2']);

    // 3. dismissDish removes dish and writes a distinct Dismissed log entry
    const targetId = afterRestart.servedDishes[0]!.id;
    expect(restarted.dismissDish(targetId, 3500)).toBe(true);
    expect(restarted.snapshot(3500).events[0]?.message).toContain('Dismissed');
  });
});

describe('DemoKitchenSimulator', () => {
  test.each(['requires_action', 'delegate', 'done', 'error'] as const)(
    'keeps the chef name separate from the %s log message',
    (kind) => {
      const kitchen = new KitchenHarnessState();
      kitchen.setMode('demo');
      const demo = new DemoKitchenSimulator(kitchen, () => {});
      demo.triggerScenario(kind);

      const [event] = kitchen.snapshot().events;
      expect(event.chefName).toBeTruthy();
      expect(event.message).toMatch(/[가-힣]/u);
      expect(event.message).not.toContain(event.chefName);
    },
  );
});

describe('classifyToolToCookingAction', () => {
  const cases: Array<[string | null | undefined, CookingAction]> = [
    [undefined, 'prep'], [null, 'prep'], ['', 'prep'], ['Read', 'prep'], ['grep_search', 'prep'],
    ['apply_patch', 'sear'], ['WRITE_FILE', 'sear'], ['bash', 'simmer'], ['exec_command', 'simmer'],
    ['run_tests', 'simmer'], ['test_suite', 'taste'], ['Lint', 'taste'], ['review_diff', 'taste'],
    ['spawn_agent', 'expedite'], ['dispatch_task', 'expedite'], ['create_subagent', 'expedite'],
    ['notify', 'plate'],
  ];

  test.each(cases)('classifies %p as %s', (tool, action) => {
    expect(classifyToolToCookingAction(tool)).toBe(action);
  });
});

describe('decodeTranscriptLine', () => {
  const lines: Array<[AgentProvider, string, Omit<HarnessHookEvent, 'sessionId' | 'provider'>]> = [
    ['claude', '{"type":"user","message":{"role":"user","content":"Fix the tests"}}', {
      kind: 'turn_start', summary: 'New order received!', detail: { request: 'Fix the tests' },
    }],
    ['claude', '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Checking files"}]}}', {
      kind: 'turn_start', summary: 'Planning next step…', detail: { activity: 'Checking files' },
    }],
    ['claude', '{"type":"tool_use","tool_name":"Read","input":{"file_path":"package.json"}}', {
      kind: 'tool_start', toolName: 'Read', summary: 'Running Read',
    }],
    ['claude', '{"type":"tool_result","is_error":true}', {
      kind: 'error', summary: 'Hit an error — recovering',
    }],
    ['codex', '{"type":"function_call","name":"exec_command","arguments":"{}","call_id":"call-1"}', {
      kind: 'tool_start', toolName: 'exec_command', summary: 'Running exec_command',
    }],
    ['codex', '{"type":"function_response","call_id":"call-1","output":"ok"}', {
      kind: 'tool_end', summary: 'Inspecting tool result',
    }],
    ['codex', '{"type":"tool_result","output":"ok"}', {
      kind: 'tool_end', summary: 'Inspecting tool result',
    }],
    ['antigravity', '{"role":"model","content":"Planning"}', {
      detail: { activity: 'Planning' }, kind: 'turn_start', summary: 'Planning next step…',
    }],
    ['antigravity', '{"kind":"permission_request","toolName":"run_command"}', {
      kind: 'requires_action', toolName: 'run_command', summary: 'Waiting for human approval',
    }],
    ['antigravity', '{"type":"ERROR","toolName":"edit_file"}', {
      kind: 'error', toolName: 'edit_file', summary: 'Hit an error — recovering',
    }],
    ['antigravity', '{"kind":"tool_use"}', {
      kind: 'tool_start', toolName: 'tool', summary: 'Running tool',
    }],
    ['claude', '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Editing"},{"type":"tool_use","id":"tu_1","name":"Edit"}]}}', {
      detail: { activity: 'Editing' },
      kind: 'tool_start', toolName: 'Edit', summary: 'Running Edit',
    }],
    ['claude', '{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu_1","content":"ok"}]}}', {
      kind: 'tool_end', summary: 'Inspecting tool result',
    }],
    ['claude', '{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu_1","is_error":true}]}}', {
      kind: 'error', summary: 'Hit an error — recovering',
    }],
    ['codex', '{"type":"response_item","payload":{"type":"function_call","name":"exec_command","arguments":"{}"}}', {
      kind: 'tool_start', toolName: 'exec_command', summary: 'Running exec_command',
    }],
    ['codex', '{"type":"response_item","payload":{"type":"custom_tool_call","name":"apply_patch","input":"***"}}', {
      kind: 'tool_start', toolName: 'apply_patch', summary: 'Running apply_patch',
    }],
    ['codex', '{"type":"response_item","payload":{"type":"function_call_output","call_id":"c1","output":"ok"}}', {
      kind: 'tool_end', summary: 'Inspecting tool result',
    }],
    ['codex', '{"type":"event_msg","payload":{"type":"exec_approval_request","tool_name":"bash"}}', {
      kind: 'requires_action', toolName: 'bash', summary: 'Waiting for human approval',
    }],
    ['codex', '{"type":"event_msg","payload":{"type":"task_complete"}}', {
      kind: 'turn_end', summary: 'Order up! Served on the buffet ✨',
    }],
    ['claude', '{"type":"assistant","message":{"role":"assistant","stop_reason":"end_turn","content":[{"type":"text","text":"All done"}]}}', {
      detail: { report: 'All done' },
      kind: 'turn_end', summary: 'Order up! Served on the buffet ✨',
    }],
    ['codex', '{"type":"function_call_output","call_id":"c2","output":"ok"}', {
      kind: 'tool_end', summary: 'Inspecting tool result',
    }],
  ];

  test.each(lines)('decodes the %s line %s', (provider, line, expected) => {
    const sessionId = `${provider}:example`;
    expect(decodeTranscriptLine(line, provider, sessionId)).toEqual({ sessionId, provider, ...expected });
  });

  test.each(['', ' \t\r\n', '{"type":', '{"type":"metadata"}', '{}'])(
    'ignores an empty, malformed, or unrelated line %p',
    (line) => expect(decodeTranscriptLine(line, 'codex', 'codex:example')).toBeNull(),
  );
});

test('the inspector keeps request, activity and final report separate across turns', () => {
  const state = new KitchenHarnessState();
  const ingest = (payload: Record<string, unknown>) => {
    const ev = decodeTranscriptLine(JSON.stringify({type: 'event_msg', payload}), 'codex', 'local')!;
    return state.applyEvent(ev);
  };
  ingest({type: 'user_message', message: 'Fix the diagram'});
  ingest({type: 'agent_message', phase: 'commentary', message: 'Checking both arms'});
  ingest({type: 'agent_reasoning', text: 'private reasoning'});
  const final = ingest({type: 'task_complete', last_agent_message: 'Updated the diagram'});
  const expected = {request: 'Fix the diagram', activity: 'Checking both arms', report: 'Updated the diagram'};
  expect(final?.detail).toEqual(expected);
  expect(state.snapshot().servedDishes[0]?.detail).toEqual(expected);
  expect(ingest({type: 'user_message', message: 'Review the next panel'})?.detail)
    .toEqual({request: 'Review the next panel'});
  expect(state.snapshot().servedDishes[0]?.detail).toEqual(expected);
});
