import type { ChefPosition, ChefPositionMap, ThemePackManifest } from './types.ts';

type Poly = ReadonlyArray<readonly [number, number]>;

/**
 * A saved drag position applies only if it was saved against the theme's current revision.
 * The server derives `revision` from theme.json + the stage background, so refreshing the art
 * or moving anchors drops stale overrides instead of leaving characters on top of furniture.
 * Themes without a revision (older servers) keep every saved position.
 */
export function currentCustomPosition(
  theme: Pick<ThemePackManifest, 'id' | 'revision'>,
  positions: ChefPositionMap,
  slotKey: string,
): ChefPosition | undefined {
  const pos = positions[theme.id]?.[slotKey];
  if (!pos) return undefined;
  if (theme.revision && pos.rev !== theme.revision) return undefined;
  return pos;
}

export function pointInPolygon(px: number, py: number, poly: Poly): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Feet at (x, y) stand on open floor: inside some walkable polygon (if any are defined) and outside every collider. */
export function isStandable(theme: Pick<ThemePackManifest, 'walkable' | 'colliders'>, x: number, y: number): boolean {
  const floors = theme.walkable ?? [];
  if (floors.length && !floors.some((p) => p.length >= 3 && pointInPolygon(x, y, p))) return false;
  return !(theme.colliders ?? []).some((c) => c.poly.length >= 3 && pointInPolygon(x, y, c.poly));
}

/**
 * Nearest standable point to (x, y), searched on rings of growing radius.
 * Stage height is 9/16 of its width, so y steps are scaled to keep the search round on screen.
 * Returns the input unchanged when the theme defines no floor data or nothing is found within reach.
 */
export function snapToStandable(
  theme: Pick<ThemePackManifest, 'walkable' | 'colliders'>,
  x: number,
  y: number,
  maxRadius = 0.45,
): [number, number] {
  if (!theme.walkable?.length && !theme.colliders?.length) return [x, y];
  if (isStandable(theme, x, y)) return [x, y];
  const aspect = 16 / 9;
  for (let r = 0.004; r <= maxRadius; r += 0.004) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    const steps = Math.max(16, Math.ceil(r * 400));
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const cx = x + Math.cos(a) * r;
      const cy = y + Math.sin(a) * r * aspect;
      if (cx < 0.03 || cx > 0.97 || cy < 0.03 || cy > 0.97) continue;
      if (!isStandable(theme, cx, cy)) continue;
      const d = Math.hypot(cx - x, (cy - y) / aspect);
      if (d < bestD) { bestD = d; best = [cx, cy]; }
    }
    if (best) return best;
  }
  return [x, y];
}
