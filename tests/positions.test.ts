import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KitchenHarnessState } from '../src/server/fsm.ts';
import { loadPersistedState, savePersistedState } from '../src/server/persistence.ts';
import { themeRevision } from '../src/server/theme-revision.ts';
import { currentCustomPosition } from '../src/shared/positions.ts';

describe('drag position revisions', () => {
  test('a saved position applies only to the theme revision it was saved against', () => {
    const positions = { coworking: { 'pass:0': { x: 0.5, y: 0.6, rev: 'aaaaaaaa1111' } } };
    expect(currentCustomPosition({ id: 'coworking', revision: 'aaaaaaaa1111' }, positions, 'pass:0')).toEqual(positions.coworking['pass:0']);
    expect(currentCustomPosition({ id: 'coworking', revision: 'bbbbbbbb2222' }, positions, 'pass:0')).toBeUndefined();
    expect(currentCustomPosition({ id: 'coworking', revision: 'aaaaaaaa1111' }, positions, 'pass:1')).toBeUndefined();
  });

  test('legacy positions without rev are dropped once the theme has a revision, kept when it does not', () => {
    const positions = { airport: { 'korean:0': { x: 0.2, y: 0.6 } } };
    expect(currentCustomPosition({ id: 'airport', revision: 'cccccccc3333' }, positions, 'korean:0')).toBeUndefined();
    expect(currentCustomPosition({ id: 'airport' }, positions, 'korean:0')).toEqual({ x: 0.2, y: 0.6 });
  });

  test('setChefPosition stores a valid rev and rejects a malformed one', () => {
    const kitchen = new KitchenHarnessState();
    expect(kitchen.setChefPosition('coworking', 'pass:0', 0.5, 0.6, 'abcdef012345')).toBe(true);
    expect(kitchen.setChefPosition('coworking', 'pass:1', 0.5, 0.6, '../../etc')).toBe(false);
    expect(kitchen.snapshot().chefPositions?.coworking?.['pass:0']).toEqual({ x: 0.5, y: 0.6, rev: 'abcdef012345' });
  });

  test('persistence keeps a valid rev and strips an invalid one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cozy-pos-'));
    const file = join(dir, 'state.json');
    try {
      savePersistedState({
        orders: [],
        servedDishes: [],
        chefPositions: { library: { 'pass:0': { x: 0.4, y: 0.5, rev: 'abcdef012345' }, 'pass:1': { x: 0.4, y: 0.5, rev: 'NOT-HEX' } } },
      }, file);
      const loaded = loadPersistedState(file).chefPositions.library!;
      expect(loaded['pass:0']).toEqual({ x: 0.4, y: 0.5, rev: 'abcdef012345' });
      expect(loaded['pass:1']).toEqual({ x: 0.4, y: 0.5 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('theme revision changes when the background or manifest changes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cozy-rev-'));
    try {
      writeFileSync(join(dir, 'bg.webp'), 'one');
      const manifest = new TextEncoder().encode('{"id":"t"}');
      const r1 = themeRevision(dir, manifest, 'bg.webp');
      expect(r1).toMatch(/^[a-f0-9]{12}$/);
      expect(themeRevision(dir, manifest, 'bg.webp')).toBe(r1);
      writeFileSync(join(dir, 'bg.webp'), 'two');
      expect(themeRevision(dir, manifest, 'bg.webp')).not.toBe(r1);
      expect(themeRevision(dir, new TextEncoder().encode('{"id":"t2"}'), 'bg.webp')).not.toBe(r1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('floor snapping', () => {
  const theme = {
    walkable: [[[0.1, 0.5], [0.5, 0.3], [0.9, 0.5], [0.5, 0.9]] as Array<[number, number]>],
    colliders: [{ id: 'table', poly: [[0.45, 0.55], [0.55, 0.55], [0.55, 0.65], [0.45, 0.65]] as Array<[number, number]> }],
  };
  test('open floor stays put', async () => {
    const { snapToStandable } = await import('../src/shared/positions.ts');
    expect(snapToStandable(theme, 0.3, 0.55)).toEqual([0.3, 0.55]);
  });
  test('a drop on a table moves to the nearest floor outside it', async () => {
    const { snapToStandable, isStandable } = await import('../src/shared/positions.ts');
    const [x, y] = snapToStandable(theme, 0.5, 0.6);
    expect(isStandable(theme, x, y)).toBe(true);
    expect(Math.hypot(x - 0.5, (y - 0.6) / (16 / 9))).toBeLessThan(0.06);
  });
  test('a drop outside the floor comes back inside', async () => {
    const { snapToStandable, isStandable } = await import('../src/shared/positions.ts');
    const [x, y] = snapToStandable(theme, 0.5, 0.95);
    expect(isStandable(theme, x, y)).toBe(true);
  });
  test('themes without floor data are left alone', async () => {
    const { snapToStandable } = await import('../src/shared/positions.ts');
    expect(snapToStandable({}, 0.5, 0.95)).toEqual([0.5, 0.95]);
  });
});
