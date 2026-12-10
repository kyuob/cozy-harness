import type { AgentChefSlot } from '../shared/types.ts';

/** Pure stage math shared by the diorama renderer (no three.js, no DOM) so it can be unit-tested. */

export const STAGE_W = 16;
export const STAGE_H = 9;

export function normToStage(nx: number, ny: number): [number, number] {
  return [(nx - 0.5) * STAGE_W, (0.5 - ny) * STAGE_H];
}

export function stageToNorm(sx: number, sy: number): [number, number] {
  return [sx / STAGE_W + 0.5, 0.5 - sy / STAGE_H];
}

export function normYToOrder(ny: number): number {
  return 100 + Math.round(ny * 1000);
}

export function pointInPoly(px: number, py: number, poly: ReadonlyArray<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pushOutOfPoly(px: number, py: number, poly: ReadonlyArray<[number, number]>): [number, number] {
  let bestX = px;
  let bestY = py;
  let bestDistSq = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j]!;
    const [bx, by] = poly[i]!;
    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby || 1e-9;
    const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
    const cx = ax + abx * t;
    const cy = ay + aby * t;
    const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      const dist = Math.sqrt(dSq) || 1e-6;
      // Push slightly outside the nearest boundary edge
      bestX = cx + ((cx - px) / dist) * 0.004;
      bestY = cy + ((cy - py) / dist) * 0.004;
    }
  }
  return [bestX, bestY];
}

export type MobilityProfile = 'anchored' | 'local' | 'roaming';

export function resolveMobility(slot: AgentChefSlot): MobilityProfile {
  // Specialized single-post stations stay anchored at their desk/counter/tower
  if (slot.station === 'chinese' || slot.station === 'japanese') return 'anchored';
  // Central pass / expediter roams around the main hall walkway
  if (slot.station === 'pass') return slot.spotIndex === 0 ? 'local' : 'roaming';
  // Department leads stay anchored at their post; assistants patrol locally; runners roam
  const mod = slot.spotIndex % 3;
  if (mod === 0) return 'anchored';
  if (mod === 1) return 'local';
  return 'roaming';
}
