import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import type { ChefSpecies, CuisineStationId, ThemePackManifest } from '../src/shared/types.ts';

const THEMES_DIR = resolve(join(import.meta.dir, '..', 'themes'));
const REQUIRED_ZONES: CuisineStationId[] = ['korean', 'western', 'mexican', 'southeast', 'chinese', 'japanese', 'pass'];
const REQUIRED_SPECIES: ChefSpecies[] = ['cat', 'fox', 'bunny', 'dog', 'bear', 'redpanda', 'otter'];
const SHEET_STATES = new Set(['idle', 'thinking', 'working', 'requires_action', 'delegating', 'done', 'error']);
const ALLOWED_ASSET_EXTS = new Set(['.webp', '.png', '.jpg', '.jpeg']);
const MAX_THEME_BYTES = 8 * 1024 * 1024;

let failed = false;

if (!existsSync(THEMES_DIR)) {
  console.error('❌ themes/ directory not found');
  process.exit(1);
}

const dirs = readdirSync(THEMES_DIR).filter((d) => /^[a-z0-9_-]{1,32}$/.test(d)).sort();
if (!dirs.length) {
  console.error('❌ No theme packs found under themes/');
  process.exit(1);
}

for (const dir of dirs) {
  let themeFailed = false;
  const fail = (themeId: string, msg: string): void => {
    console.error(`❌ [${themeId}] ${msg}`);
    failed = true;
    themeFailed = true;
  };

  const base = resolve(THEMES_DIR, dir);
  const manifestPath = join(base, 'theme.json');
  if (!existsSync(manifestPath)) {
    fail(dir, 'Missing theme.json');
    continue;
  }

  let manifest: ThemePackManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ThemePackManifest;
  } catch (err) {
    fail(dir, `Invalid JSON in theme.json: ${String(err)}`);
    continue;
  }

  if (manifest.schemaVersion !== 1) fail(dir, 'schemaVersion must be 1');
  if (manifest.id !== dir) fail(dir, `id "${manifest.id}" must match folder name "${dir}"`);
  if (!manifest.name?.ko || !manifest.name?.en) fail(dir, 'name.ko and name.en are required');

  const checkAsset = (rel: string, label: string): number => {
    const abs = resolve(base, rel);
    if (!abs.startsWith(base)) {
      fail(dir, `${label} escapes theme directory: ${rel}`);
      return 0;
    }
    const ext = extname(abs).toLowerCase();
    if (!ALLOWED_ASSET_EXTS.has(ext)) {
      fail(dir, `${label} has disallowed extension (${ext}): ${rel}`);
      return 0;
    }
    if (!existsSync(abs)) {
      fail(dir, `${label} file missing: ${rel}`);
      return 0;
    }
    return statSync(abs).size;
  };

  let totalBytes = statSync(manifestPath).size;
  totalBytes += checkAsset(manifest.stage?.bg ?? '', 'stage.bg');

  const stageMode = manifest.stage?.mode ?? 'sprites';
  if (stageMode !== 'living' && stageMode !== 'sprites') {
    fail(dir, `stage.mode must be "living" or "sprites", got "${String(stageMode)}"`);
  }
  for (const s of manifest.stage?.steamSpots ?? []) {
    if (s.x < 0 || s.x > 1 || s.y < 0 || s.y > 1) {
      fail(dir, `steamSpot (${s.x}, ${s.y}) out of 0..1 bounds`);
    }
  }

  for (const occ of manifest.occluders ?? []) {
    if (!occ.id || !occ.src) fail(dir, 'Occluder missing id or src');
    if (occ.depthY < 0 || occ.depthY > 1) fail(dir, `Occluder "${occ.id}" depthY out of 0..1 bounds`);
    if (occ.rect) {
      const [rx, ry, rw, rh] = occ.rect;
      if (rx < 0 || ry < 0 || rw <= 0 || rh <= 0 || rx + rw > 1.001 || ry + rh > 1.001) {
        fail(dir, `Occluder "${occ.id}" rect [${occ.rect.join(', ')}] out of 0..1 bounds`);
      }
    }
    totalBytes += checkAsset(occ.src, `occluders.${occ.id}`);
  }

  const pointInPoly = (px: number, py: number, poly: Array<[number, number]>): boolean => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]!;
      const [xj, yj] = poly[j]!;
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi) {
        inside = !inside;
      }
    }
    return inside;
  };

  (manifest.walkable ?? []).forEach((poly, i) => {
    if (!Array.isArray(poly) || poly.length < 3) fail(dir, `walkable[${i}] must have at least 3 vertices`);
    else if (poly.some(([x, y]) => x < 0 || x > 1 || y < 0 || y > 1)) fail(dir, `walkable[${i}] has a vertex outside 0..1`);
  });
  for (const col of manifest.colliders ?? []) {
    if (!col.id || !col.poly || col.poly.length < 3) {
      fail(dir, `Collider "${col.id ?? '?'}" must have at least 3 vertices`);
    }
  }

  if (manifest.walkGraph) {
    const nodeIds = new Set(Object.keys(manifest.walkGraph.nodes));
    for (const [id, [nx, ny]] of Object.entries(manifest.walkGraph.nodes)) {
      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) fail(dir, `walkGraph node "${id}" out of 0..1 bounds`);
      for (const col of manifest.colliders ?? []) {
        if (col.poly.length >= 3 && pointInPoly(nx, ny, col.poly)) {
          fail(dir, `walkGraph node "${id}" sits inside collider "${col.id}"`);
        }
      }
    }
    const adj = new Map<string, string[]>();
    for (const id of nodeIds) adj.set(id, []);
    for (const [a, b] of manifest.walkGraph.edges) {
      if (!nodeIds.has(a) || !nodeIds.has(b)) {
        fail(dir, `walkGraph edge references unknown node: ${a} -> ${b}`);
        continue;
      }
      adj.get(a)!.push(b);
      adj.get(b)!.push(a);
    }
    if (nodeIds.size > 1) {
      const start = [...nodeIds][0]!;
      const visited = new Set<string>([start]);
      const queue = [start];
      while (queue.length) {
        const cur = queue.shift()!;
        for (const nxt of adj.get(cur) ?? []) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }
      if (visited.size !== nodeIds.size) {
        fail(dir, `walkGraph is disconnected (${visited.size}/${nodeIds.size} reachable)`);
      }
    }
  }

  const allAnchors: Array<{ zone: string; idx: number; x: number; y: number }> = [];
  for (const z of REQUIRED_ZONES) {
    const zone = manifest.zones?.[z];
    if (!zone || !zone.anchors?.length) {
      fail(dir, `Missing zone or anchors for "${z}"`);
      continue;
    }
    zone.anchors.forEach((a, idx) => {
      if (a.x < 0 || a.x > 1 || a.y < 0 || a.y > 1) {
        fail(dir, `Anchor out of 0..1 bounds in zone "${z}"`);
      }
      for (const col of manifest.colliders ?? []) {
        if (col.poly.length >= 3 && pointInPoly(a.x, a.y, col.poly)) {
          fail(dir, `Anchor (${a.x}, ${a.y}) in zone "${z}" sits inside collider "${col.id}"`);
        }
      }
      const floors = manifest.walkable ?? [];
      if (floors.length && !floors.some((poly) => poly.length >= 3 && pointInPoly(a.x, a.y, poly))) {
        fail(dir, `Anchor (${a.x}, ${a.y}) in zone "${z}" is outside every walkable floor polygon`);
      }
      allAnchors.push({ zone: z, idx, x: a.x, y: a.y });
    });
  }
  for (let i = 0; i < allAnchors.length; i++) {
    const a = allAnchors[i]!;
    for (let j = i + 1; j < allAnchors.length; j++) {
      const b = allAnchors[j]!;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (dist < 0.04) {
        fail(dir, `Anchors ${a.zone}[${a.idx}] and ${b.zone}[${b.idx}] are too close (${dist.toFixed(3)} < 0.04)`);
      }
    }
  }

  if (!manifest.hubSlots?.length) fail(dir, 'hubSlots must have at least 1 slot');
  for (const h of manifest.hubSlots ?? []) {
    if (h.x < 0 || h.x > 1 || h.y < 0 || h.y > 1) {
      fail(dir, `hubSlot (${h.x}, ${h.y}) out of 0..1 bounds`);
    }
  }
  const castEntries = Object.entries(manifest.cast ?? {});
  const delivEntries = Object.entries(manifest.deliverables ?? {});
  if (stageMode === 'sprites') {
    if (!castEntries.length) fail(dir, 'sprites mode requires at least 1 cast sprite');
    if (!delivEntries.length) fail(dir, 'sprites mode requires at least 1 deliverable sprite');
  }
  for (const [sp, rel] of castEntries) {
    totalBytes += checkAsset(rel, `cast.${sp}`);
  }
  if ('animatedCast' in (manifest as object)) {
    fail(dir, 'animatedCast (3-part rig) was removed in v0.5; use spriteSheets 2x2 sheets instead');
  }
  const sheetEntries = Object.entries(manifest.spriteSheets ?? {});
  if (sheetEntries.length > 0) {
    for (const reqSp of REQUIRED_SPECIES) {
      if (!manifest.spriteSheets?.[reqSp]) {
        fail(dir, `spriteSheets is missing required species "${reqSp}"`);
      }
    }
    const countedFiles = new Set<string>();
    for (const [sp, sheet] of sheetEntries) {
      if (!sheet.cols || sheet.cols < 1 || !sheet.rows || sheet.rows < 1) {
        fail(dir, `spriteSheets.${sp} must have cols >= 1 and rows >= 1`);
      }
      const sz = checkAsset(sheet.src, `spriteSheets.${sp}`);
      if (!countedFiles.has(sheet.src)) {
        countedFiles.add(sheet.src);
        totalBytes += sz;
      }
      for (const [st, variant] of Object.entries(sheet.states ?? {})) {
        if (!variant) continue;
        if (!SHEET_STATES.has(st)) {
          fail(dir, `spriteSheets.${sp}.states.${st} is not a known activity state (${[...SHEET_STATES].join(', ')})`);
        }
        if (!variant.cols || variant.cols < 1 || !variant.rows || variant.rows < 1) {
          fail(dir, `spriteSheets.${sp}.states.${st} must have cols >= 1 and rows >= 1`);
        }
        const vsz = checkAsset(variant.src, `spriteSheets.${sp}.states.${st}`);
        if (!countedFiles.has(variant.src)) {
          countedFiles.add(variant.src);
          totalBytes += vsz;
        }
      }
    }
  }
  for (const [st, rel] of delivEntries) {
    totalBytes += checkAsset(rel, `deliverables.${st}`);
  }
  if (!existsSync(join(base, 'CREDITS.md'))) {
    fail(dir, 'Missing CREDITS.md (required for open-source provenance)');
  }
  if (totalBytes > MAX_THEME_BYTES) {
    fail(dir, `Theme size ${(totalBytes / 1024 / 1024).toFixed(2)} MB exceeds 8 MB budget`);
  }
  if (themeFailed) {
    console.error(`❌ [${dir}] failed validation (${(totalBytes / 1024).toFixed(0)} KB)`);
  } else {
    console.log(
      `✅ [${dir}] valid (${(totalBytes / 1024).toFixed(0)} KB, ${sheetEntries.length} sheets, ${manifest.occluders?.length ?? 0} occluders, ${manifest.hubSlots?.length ?? 0} hub slots)`,
    );
  }
}

if (failed) process.exit(1);
console.log(`All ${dirs.length} theme pack(s) validated cleanly.`);
