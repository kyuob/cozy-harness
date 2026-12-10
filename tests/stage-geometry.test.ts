import { describe, expect, test } from 'bun:test';
import { normToStage, normYToOrder, pointInPoly, pushOutOfPoly, resolveMobility, stageToNorm } from '../src/client/stage-geometry.ts';
import { advanceSheetClock } from '../src/shared/sheets.ts';
import type { AgentChefSlot } from '../src/shared/types.ts';

describe('stage geometry', () => {
  test('normalized <-> stage coordinates round-trip', () => {
    expect(normToStage(0.5, 0.5)).toEqual([0, 0]);
    expect(normToStage(0, 0)).toEqual([-8, 4.5]);
    const [x, y] = stageToNorm(...normToStage(0.27, 0.81));
    expect(x).toBeCloseTo(0.27, 9);
    expect(y).toBeCloseTo(0.81, 9);
  });

  test('lower on screen draws in front', () => {
    expect(normYToOrder(0.8)).toBeGreaterThan(normYToOrder(0.5));
    expect(normYToOrder(0)).toBe(100);
  });

  test('pointInPoly and pushOutOfPoly', () => {
    const sq: Array<[number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];
    expect(pointInPoly(0.5, 0.5, sq)).toBe(true);
    expect(pointInPoly(1.5, 0.5, sq)).toBe(false);
    const [px, py] = pushOutOfPoly(0.9, 0.5, sq);
    expect(pointInPoly(px, py, sq)).toBe(false);
    expect(px).toBeGreaterThan(1);
    expect(py).toBeCloseTo(0.5, 6);
  });

  test('mobility by station and spot', () => {
    const slot = (station: string, spotIndex: number) => ({ station, spotIndex }) as unknown as AgentChefSlot;
    expect(resolveMobility(slot('japanese', 2))).toBe('anchored');
    expect(resolveMobility(slot('pass', 0))).toBe('local');
    expect(resolveMobility(slot('pass', 1))).toBe('roaming');
    expect(resolveMobility(slot('korean', 3))).toBe('anchored');
    expect(resolveMobility(slot('korean', 4))).toBe('local');
  });
});

describe('advanceSheetClock', () => {
  test('idle holds frame 0', () => {
    expect(advanceSheetClock(2.5, 1, 1.3, 'idle', 4)).toEqual({ clock: 0, frame: 0 });
  });
  test('thinking plays slower than working and wraps', () => {
    const think = advanceSheetClock(0, 1, 2, 'thinking', 4);
    const work = advanceSheetClock(0, 1, 2, 'working', 4);
    expect(think.clock).toBeCloseTo(1.3, 9);
    expect(work.clock).toBeCloseTo(2, 9);
    expect(advanceSheetClock(3.5, 1, 1, 'working', 4)).toEqual({ clock: 0.5, frame: 0 });
  });
});
