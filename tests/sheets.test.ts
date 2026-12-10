import { describe, expect, test } from 'bun:test';
import { resolveSheetVariant, sheetFrameOffset } from '../src/shared/sheets.ts';
import type { SpriteSheetSpec } from '../src/shared/types.ts';

const base: SpriteSheetSpec = { src: 'sheets/cat_2x2.webp', cols: 2, rows: 2, fps: 1.3 };

describe('resolveSheetVariant', () => {
  test('falls back to the base sheet when a theme has no state sheets', () => {
    expect(resolveSheetVariant(base, 'thinking')).toEqual({ key: 'base', src: base.src, cols: 2, rows: 2, fps: 1.3 });
  });

  test('uses the dedicated sheet for a state and inherits fps', () => {
    const spec: SpriteSheetSpec = { ...base, states: { requires_action: { src: 'sheets/cat_alert_2x2.webp', cols: 2, rows: 2 } } };
    expect(resolveSheetVariant(spec, 'requires_action')).toEqual({
      key: 'requires_action',
      src: 'sheets/cat_alert_2x2.webp',
      cols: 2,
      rows: 2,
      fps: 1.3,
    });
    expect(resolveSheetVariant(spec, 'working').key).toBe('base');
  });

  test('ignores a malformed state sheet', () => {
    const spec = { ...base, states: { done: { src: 'x.webp', cols: 0, rows: 2 } } } as SpriteSheetSpec;
    expect(resolveSheetVariant(spec, 'done').key).toBe('base');
  });
});

describe('sheetFrameOffset', () => {
  test('reads frames left to right, top to bottom (three.js origin bottom-left)', () => {
    expect(sheetFrameOffset(0, 2, 2)).toEqual([0, 0.5]);
    expect(sheetFrameOffset(1, 2, 2)).toEqual([0.5, 0.5]);
    expect(sheetFrameOffset(2, 2, 2)).toEqual([0, 0]);
    expect(sheetFrameOffset(3, 2, 2)).toEqual([0.5, 0]);
  });

  test('wraps out-of-range and fractional frames', () => {
    expect(sheetFrameOffset(4, 2, 2)).toEqual([0, 0.5]);
    expect(sheetFrameOffset(-1, 2, 2)).toEqual([0.5, 0]);
    expect(sheetFrameOffset(2.9, 2, 2)).toEqual([0, 0]);
  });
});
