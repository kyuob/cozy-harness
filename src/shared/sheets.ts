import type { ActivityState, SpriteSheetFrames, SpriteSheetSpec } from './types.ts';

export interface ResolvedSheet extends SpriteSheetFrames {
  /** 'base' or the activity state whose dedicated sheet is used. */
  key: string;
}

/** Pick the sheet for a state: its dedicated sheet when the theme has one, otherwise the base sheet. */
export function resolveSheetVariant(spec: SpriteSheetSpec, state: ActivityState): ResolvedSheet {
  const variant = spec.states?.[state];
  if (variant && variant.src && variant.cols >= 1 && variant.rows >= 1) {
    return { key: state, src: variant.src, cols: variant.cols, rows: variant.rows, fps: variant.fps ?? spec.fps };
  }
  return { key: 'base', src: spec.src, cols: spec.cols, rows: spec.rows, fps: spec.fps };
}

/** Texture offset (three.js, origin bottom-left) for a frame index in a cols×rows sheet read left→right, top→bottom. */
export function sheetFrameOffset(frame: number, cols: number, rows: number): [number, number] {
  const total = Math.max(1, cols * rows);
  const f = ((Math.floor(frame) % total) + total) % total;
  const col = f % cols;
  const row = Math.floor(f / cols);
  return [col / cols, 1 - (row + 1) / rows];
}

/** Playback speed per state: idle holds frame 0, thinking is slow, working normal, alerts a bit faster. */
export function sheetSpeedFor(state: ActivityState): number {
  if (state === 'idle') return 0;
  if (state === 'thinking') return 0.65;
  if (state === 'working') return 1.0;
  return 1.15;
}

/** Advance a sheet's playback clock by dt seconds and return the frame to show. */
export function advanceSheetClock(
  clock: number,
  dt: number,
  fps: number,
  state: ActivityState,
  totalFrames: number,
): { clock: number; frame: number } {
  const speed = sheetSpeedFor(state);
  if (speed === 0 || totalFrames <= 1) return { clock: 0, frame: 0 };
  const next = (clock + dt * fps * speed) % totalFrames;
  return { clock: next, frame: Math.floor(next) % totalFrames };
}
