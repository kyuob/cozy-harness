import * as THREE from 'three';
import type { AgentChefSlot, ChefPositionMap, CuisineStationId, ServedDish, ThemePackManifest } from '../shared/types.ts';

export interface LabelProjection {
  id: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface DioramaSceneController {
  loadTheme(manifest: ThemePackManifest): void;
  syncChefs(chefs: readonly AgentChefSlot[]): void;
  syncChefPositions(positions: ChefPositionMap): void;
  syncDishes(dishes: readonly ServedDish[]): void;
  focusStation(station: CuisineStationId | 'overview'): void;
  focusChef(chefId: string): void;
  focusDish(dishId: string): void;
  dispose(): void;
}

const STAGE_W = 16;
const STAGE_H = 9;

function normToStage(nx: number, ny: number): [number, number] {
  return [(nx - 0.5) * STAGE_W, (0.5 - ny) * STAGE_H];
}

function stageToNorm(sx: number, sy: number): [number, number] {
  return [sx / STAGE_W + 0.5, 0.5 - sy / STAGE_H];
}

function normYToOrder(ny: number): number {
  return 100 + Math.round(ny * 1000);
}

function pointInPoly(px: number, py: number, poly: ReadonlyArray<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pushOutOfPoly(px: number, py: number, poly: ReadonlyArray<[number, number]>): [number, number] {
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

function makeRadialTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, inner);
  g.addColorStop(0.45, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

type MobilityProfile = 'anchored' | 'local' | 'roaming';

function resolveMobility(slot: AgentChefSlot): MobilityProfile {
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

interface ChefSpriteActor {
  id: string;
  slotKey: string;
  species: string;
  station: CuisineStationId;
  mobility: MobilityProfile;
  state: AgentChefSlot['state'];
  cookingAction: AgentChefSlot['cookingAction'];
  livingMode: boolean;
  root: THREE.Group;
  sprite: THREE.Mesh;
  shadow: THREE.Mesh;
  alertHalo: THREE.Mesh;
  rigGroup?: THREE.Group;
  bodyMesh?: THREE.Mesh;
  headPivot?: THREE.Group;
  headMesh?: THREE.Mesh;
  armPivot?: THREE.Group;
  armMesh?: THREE.Mesh;
  sheetTex?: THREE.Texture;
  sheetCols?: number;
  sheetRows?: number;
  sheetFps?: number;
  sheetClock?: number;
  sheetFrame?: number;
  baseX: number;
  baseY: number;
  homeX: number;
  homeY: number;
  homeNode?: string;
  waypoints: Array<[number, number]>;
  walkBlend: number; // smooth 0..1 transition between idle and walking
  stuckTime: number;
  walkWait: number;
  baseScale: number;
  facing: number; // 1 or -1
  phase: number;
  spriteH: number;
}

interface DishSpriteActor {
  id: string;
  station: CuisineStationId;
  tableSlot: number;
  root: THREE.Group;
  sprite: THREE.Mesh;
  glow: THREE.Mesh;
  sparkle: THREE.Mesh;
  baseX: number;
  baseY: number;
  phase: number;
}

export function createDioramaScene(
  canvas: HTMLCanvasElement,
  callbacks: {
    onSelectChef(chefId: string): void;
    onSelectDish(dishId: string): void;
    onMoveChef?(themeId: string, slotKey: string, x: number, y: number): void;
    onLabels(chefLabels: LabelProjection[], dishLabels: LabelProjection[]): void;
  },
): DioramaSceneController {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xefe5d5);

  const camera = new THREE.OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 50);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);

  const texLoader = new THREE.TextureLoader();
  const textureCache = new Map<string, { tex: THREE.Texture; loaded: boolean; listeners: Array<(t: THREE.Texture) => void> }>();

  function getTexture(url: string, onLoad?: (tex: THREE.Texture) => void, premultiply = false): THREE.Texture {
    const cacheKey = premultiply ? `${url}#pma` : url;
    const existing = textureCache.get(cacheKey);
    if (existing) {
      if (onLoad) {
        if (existing.loaded) onLoad(existing.tex);
        else existing.listeners.push(onLoad);
      }
      return existing.tex;
    }
    const entry = { tex: null as unknown as THREE.Texture, loaded: false, listeners: onLoad ? [onLoad] : [] };
    const tex = texLoader.load(url, (loaded) => {
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.premultiplyAlpha = premultiply;
      loaded.minFilter = THREE.LinearFilter;
      loaded.magFilter = THREE.LinearFilter;
      loaded.needsUpdate = true;
      entry.loaded = true;
      for (const cb of entry.listeners.splice(0)) cb(loaded);
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.premultiplyAlpha = premultiply;
    entry.tex = tex;
    textureCache.set(cacheKey, entry);
    return tex;
  }

  const shadowTex = makeRadialTexture('rgba(32, 20, 10, 0.54)', 'rgba(32, 20, 10, 0.22)', 'rgba(32, 20, 10, 0)');
  const goldGlowTex = makeRadialTexture('rgba(255, 224, 128, 0.78)', 'rgba(255, 204, 88, 0.30)', 'rgba(255, 204, 88, 0)');
  const workGlowTex = makeRadialTexture('rgba(255, 236, 170, 0.56)', 'rgba(255, 214, 118, 0.22)', 'rgba(255, 214, 118, 0)');
  const thinkGlowTex = makeRadialTexture('rgba(150, 218, 255, 0.56)', 'rgba(120, 195, 255, 0.20)', 'rgba(120, 195, 255, 0)');
  const alertTex = makeRadialTexture('rgba(255, 166, 48, 0.85)', 'rgba(255, 128, 32, 0.35)', 'rgba(255, 128, 32, 0)');
  const errorTex = makeRadialTexture('rgba(255, 96, 86, 0.78)', 'rgba(255, 80, 70, 0.28)', 'rgba(255, 80, 70, 0)');
  const steamTex = makeRadialTexture('rgba(255, 252, 245, 0.55)', 'rgba(255, 248, 236, 0.22)', 'rgba(255, 248, 236, 0)');

  // Layer 1: Crisp static background diorama stage plane (zero background distortion)
  const bgGeo = new THREE.PlaneGeometry(STAGE_W, STAGE_H);
  const bgMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const bgMesh = new THREE.Mesh(bgGeo, bgMat);
  bgMesh.position.set(0, 0, 0);
  bgMesh.renderOrder = 0;
  scene.add(bgMesh);

  // Layer 5: Rising steam wisps
  const MAX_STEAM = 30;
  const steamPos = new Float32Array(MAX_STEAM * 3);
  const steamAttr = new THREE.BufferAttribute(steamPos, 3).setUsage(THREE.DynamicDrawUsage);
  const steamGeo = new THREE.BufferGeometry().setAttribute('position', steamAttr);
  const steamMat = new THREE.PointsMaterial({
    map: steamTex,
    size: 0.52,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    depthTest: false,
  });
  const steamPoints = new THREE.Points(steamGeo, steamMat);
  steamPoints.renderOrder = 1500;
  steamPoints.frustumCulled = false;
  scene.add(steamPoints);

  const occluderGroup = new THREE.Group();
  scene.add(occluderGroup);

  const debugMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === 'stage';
  const debugGroup = new THREE.Group();
  debugGroup.visible = debugMode;
  scene.add(debugGroup);

  let activeTheme: ThemePackManifest | null = null;
  let lastChefs: readonly AgentChefSlot[] = [];
  let lastDishes: readonly ServedDish[] = [];
  const chefActors = new Map<string, ChefSpriteActor>();
  const dishActors = new Map<string, DishSpriteActor>();
  let walkAdj = new Map<string, Array<{ to: string; cost: number }>>();

  // Smooth pan / zoom state
  let width = 1;
  let height = 1;
  let baseZoom = 1;
  let camX = 0;
  let camY = 0;
  let camZoom = 1;
  let targetX = 0;
  let targetY = 0;
  let targetZoom = 1;

  let savedPositions: ChefPositionMap = {};
  let dragId: number | null = null;
  let dragMoved = false;
  let draggingChefId: string | null = null;
  let chefDragActive = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let lastPtrX = 0;
  let lastPtrY = 0;
  let disposed = false;
  let frameId = 0;
  let lastNow = 0;
  let elapsed = 0;

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const proj = new THREE.Vector3();
  const unproj = new THREE.Vector3();

  function updateCameraBounds(): void {
    const viewAspect = width / Math.max(1, height);
    const stageAspect = STAGE_W / STAGE_H;
    // Cover-fit slightly so the diorama fills the viewport generously with zero awkward margins
    if (viewAspect > stageAspect) {
      const halfH = STAGE_H * 0.5;
      const halfW = halfH * viewAspect;
      camera.left = -halfW;
      camera.right = halfW;
      camera.top = halfH;
      camera.bottom = -halfH;
      baseZoom = 1.04;
    } else {
      const halfW = STAGE_W * 0.5;
      const halfH = halfW / viewAspect;
      camera.left = -halfW;
      camera.right = halfW;
      camera.top = halfH;
      camera.bottom = -halfH;
      baseZoom = 1.04;
    }
    camera.zoom = camZoom * baseZoom;
    camera.updateProjectionMatrix();
  }

  function resize(): void {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    if (w === width && h === height) return;
    width = w;
    height = h;
    renderer.setSize(w, h, false);
    updateCameraBounds();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  function clampPan(): void {
    const maxPanX = Math.max(0, (STAGE_W * 0.5) * (1 - 1 / Math.max(1, targetZoom)) + 1.2);
    const maxPanY = Math.max(0, (STAGE_H * 0.5) * (1 - 1 / Math.max(1, targetZoom)) + 0.8);
    targetX = THREE.MathUtils.clamp(targetX, -maxPanX, maxPanX);
    targetY = THREE.MathUtils.clamp(targetY, -maxPanY, maxPanY);
  }

  function screenToStage(clientX: number, clientY: number): [number, number] {
    const rect = canvas.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;
    unproj.set(ndcX, ndcY, 0).unproject(camera);
    return [unproj.x, unproj.y];
  }

  function pickChefAt(clientX: number, clientY: number): string | null {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1, 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2);
    raycaster.setFromCamera(pointer, camera);
    const chefSprites = [...chefActors.values()].map((c) => c.sprite);
    const chefHits = raycaster.intersectObjects(chefSprites, false);
    let bestChefId: string | null = null;
    let bestDist = Infinity;
    for (const h of chefHits) {
      const id = h.object.userData?.chefId ? String(h.object.userData.chefId) : null;
      if (!id) continue;
      const actor = chefActors.get(id);
      const d = actor ? Math.hypot(h.point.x - actor.baseX, h.point.y - actor.baseY) : Infinity;
      if (d < bestDist) {
        bestDist = d;
        bestChefId = id;
      }
    }
    return bestChefId;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragId = e.pointerId;
    dragMoved = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    lastPtrX = e.clientX;
    lastPtrY = e.clientY;
    chefDragActive = false;
    draggingChefId = null;

    const hitChef = pickChefAt(e.clientX, e.clientY);
    if (hitChef) {
      const actor = chefActors.get(hitChef);
      if (actor) {
        const [wx, wy] = screenToStage(e.clientX, e.clientY);
        draggingChefId = hitChef;
        dragOffsetX = actor.baseX - wx;
        dragOffsetY = actor.baseY - wy;
      }
    }
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (dragId === null) {
      canvas.style.cursor = pickChefAt(e.clientX, e.clientY) ? 'grab' : '';
      return;
    }
    if (dragId !== e.pointerId) return;

    if (draggingChefId) {
      if (!chefDragActive && Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) > 5) {
        chefDragActive = true;
        dragMoved = true;
        canvas.style.cursor = 'grabbing';
      }
      if (chefDragActive) {
        const actor = chefActors.get(draggingChefId);
        if (actor) {
          const [wx, wy] = screenToStage(e.clientX, e.clientY);
          const [rawNx, rawNy] = stageToNorm(wx + dragOffsetX, wy + dragOffsetY);
          const nx = THREE.MathUtils.clamp(rawNx, 0.03, 0.97);
          const ny = THREE.MathUtils.clamp(rawNy, 0.03, 0.97);
          const [sx, sy] = normToStage(nx, ny);
          actor.baseX = sx;
          actor.baseY = sy;
          actor.homeX = sx;
          actor.homeY = sy;
          actor.waypoints = [];
        }
      }
      return;
    }

    const dx = e.clientX - lastPtrX;
    const dy = e.clientY - lastPtrY;
    lastPtrX = e.clientX;
    lastPtrY = e.clientY;
    if (Math.hypot(dx, dy) > 2) dragMoved = true;
    const worldPerPxX = (camera.right - camera.left) / (camera.zoom * width);
    const worldPerPxY = (camera.top - camera.bottom) / (camera.zoom * height);
    targetX -= dx * worldPerPxX;
    targetY += dy * worldPerPxY;
    clampPan();
  });

  canvas.addEventListener('pointerup', (e) => {
    if (dragId !== e.pointerId) return;
    dragId = null;

    if (draggingChefId && chefDragActive) {
      const actor = chefActors.get(draggingChefId);
      draggingChefId = null;
      chefDragActive = false;
      canvas.style.cursor = 'grab';
      if (actor && activeTheme) {
        const [rawNx, rawNy] = stageToNorm(actor.baseX, actor.baseY);
        const nx = Math.round(THREE.MathUtils.clamp(rawNx, 0.03, 0.97) * 10000) / 10000;
        const ny = Math.round(THREE.MathUtils.clamp(rawNy, 0.03, 0.97) * 10000) / 10000;
        if (!savedPositions[activeTheme.id]) savedPositions[activeTheme.id] = {};
        savedPositions[activeTheme.id]![actor.slotKey] = { x: nx, y: ny };
        callbacks.onMoveChef?.(activeTheme.id, actor.slotKey, nx, ny);
      }
      return;
    }

    const clickedChefId = draggingChefId;
    draggingChefId = null;
    chefDragActive = false;
    if (dragMoved) return;

    const rect = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2);
    raycaster.setFromCamera(pointer, camera);

    // Check completed deliverables on central table first (pick closest center if hitboxes overlap)
    const dishSprites = [...dishActors.values()].map((d) => d.sprite);
    const dishHits = raycaster.intersectObjects(dishSprites, false);
    if (dishHits.length) {
      let bestDishId: string | null = null;
      let bestDist = Infinity;
      for (const h of dishHits) {
        const id = h.object.userData?.dishId ? String(h.object.userData.dishId) : null;
        if (!id) continue;
        const actor = dishActors.get(id);
        const d = actor ? Math.hypot(h.point.x - actor.baseX, h.point.y - actor.baseY) : Infinity;
        if (d < bestDist) {
          bestDist = d;
          bestDishId = id;
        }
      }
      if (bestDishId) {
        callbacks.onSelectDish(bestDishId);
        return;
      }
    }

    const bestChefId = clickedChefId ?? pickChefAt(e.clientX, e.clientY);
    if (bestChefId) {
      callbacks.onSelectChef(bestChefId);
    }
  });

  canvas.addEventListener('pointercancel', (e) => {
    if (dragId === e.pointerId) {
      dragId = null;
      draggingChefId = null;
      chefDragActive = false;
      canvas.style.cursor = '';
    }
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    targetZoom = THREE.MathUtils.clamp(targetZoom * (1 - Math.sign(e.deltaY) * 0.12), 0.92, 2.5);
    clampPan();
  }, { passive: false });

  function disposeActorGroup(root: THREE.Group): void {
    scene.remove(root);
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }

  function disposeChefActor(actor: ChefSpriteActor): void {
    actor.sheetTex?.dispose();
    actor.sheetTex = undefined;
    disposeActorGroup(actor.root);
  }

  function themeAssetUrl(relPath: string): string {
    if (!activeTheme) return '';
    return `/themes/${activeTheme.id}/${relPath}`;
  }

  function buildWalkIndex(manifest: ThemePackManifest): void {
    walkAdj = new Map();
    const g = manifest.walkGraph;
    if (!g) return;
    for (const id of Object.keys(g.nodes)) walkAdj.set(id, []);
    for (const [a, b] of g.edges) {
      const pa = g.nodes[a];
      const pb = g.nodes[b];
      if (!pa || !pb) continue;
      const cost = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      walkAdj.get(a)?.push({ to: b, cost });
      walkAdj.get(b)?.push({ to: a, cost });
    }
  }

  function nearestWalkNode(nx: number, ny: number): string | null {
    const g = activeTheme?.walkGraph;
    if (!g) return null;
    let bestId: string | null = null;
    let bestD = Infinity;
    for (const [id, [px, py]] of Object.entries(g.nodes)) {
      const d = Math.hypot(px - nx, py - ny);
      if (d < bestD) {
        bestD = d;
        bestId = id;
      }
    }
    return bestId;
  }

  function computeWalkPath(
    fromSX: number,
    fromSY: number,
    toSX: number,
    toSY: number,
    explicitDestNode?: string,
  ): Array<[number, number]> {
    const g = activeTheme?.walkGraph;
    if (!g || !Object.keys(g.nodes).length) return [[toSX, toSY]];
    const [fnx, fny] = stageToNorm(fromSX, fromSY);
    const [tnx, tny] = stageToNorm(toSX, toSY);
    const startId = nearestWalkNode(fnx, fny);
    const endId = (explicitDestNode && g.nodes[explicitDestNode]) ? explicitDestNode : nearestWalkNode(tnx, tny);
    if (!startId || !endId) return [[toSX, toSY]];

    // Dijkstra / A* over open-floor corridor graph
    const dist = new Map<string, number>([[startId, 0]]);
    const prev = new Map<string, string>();
    const open = new Set<string>([startId]);
    const goalPos = g.nodes[endId]!;

    while (open.size > 0) {
      let cur: string | null = null;
      let bestF = Infinity;
      for (const id of open) {
        const p = g.nodes[id]!;
        const f = (dist.get(id) ?? Infinity) + Math.hypot(p[0] - goalPos[0], p[1] - goalPos[1]);
        if (f < bestF) {
          bestF = f;
          cur = id;
        }
      }
      if (!cur || cur === endId) break;
      open.delete(cur);
      const curD = dist.get(cur) ?? Infinity;
      for (const edge of walkAdj.get(cur) ?? []) {
        const nd = curD + edge.cost;
        if (nd < (dist.get(edge.to) ?? Infinity)) {
          dist.set(edge.to, nd);
          prev.set(edge.to, cur);
          open.add(edge.to);
        }
      }
    }

    const nodeSeq: string[] = [];
    if (startId === endId || prev.has(endId)) {
      let c: string | undefined = endId;
      while (c) {
        nodeSeq.push(c);
        if (c === startId) break;
        c = prev.get(c);
      }
      nodeSeq.reverse();
    }

    const pts: Array<[number, number]> = [];
    for (const id of nodeSeq) {
      const [nx, ny] = g.nodes[id]!;
      const [sx, sy] = normToStage(nx, ny);
      if (pts.length === 0 && Math.hypot(sx - fromSX, sy - fromSY) < 0.22) continue;
      pts.push([sx, sy]);
    }
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last[0] - toSX, last[1] - toSY) > 0.08) {
      pts.push([toSX, toSY]);
    }
    return pts;
  }

  function resolveChefAnchor(slot: AgentChefSlot): { x: number; y: number; scale: number; facing: number; tint: string; node?: string; slotKey: string } {
    const slotKey = `${slot.station}:${slot.spotIndex}`;
    const zone = activeTheme?.zones[slot.station] ?? activeTheme?.zones.pass;
    const anchors = zone?.anchors ?? [{ x: 0.5, y: 0.6, scale: 1, facing: 'right', lightTint: '#ffffff' }];
    const anchor = anchors[slot.spotIndex % anchors.length] ?? anchors[0]!;
    const custom = activeTheme ? savedPositions[activeTheme.id]?.[slotKey] : undefined;
    const [sx, sy] = normToStage(custom ? custom.x : anchor.x, custom ? custom.y : anchor.y);
    return {
      x: sx,
      y: sy,
      scale: anchor.scale ?? 1,
      facing: anchor.facing === 'left' ? -1 : 1,
      tint: anchor.lightTint ?? '#ffffff',
      node: anchor.node,
      slotKey,
    };
  }

  function syncChefPositions(positions: ChefPositionMap): void {
    savedPositions = {};
    for (const [t, slots] of Object.entries(positions)) {
      savedPositions[t] = {};
      for (const [k, pos] of Object.entries(slots)) savedPositions[t]![k] = { x: pos.x, y: pos.y };
    }
    if (activeTheme && lastChefs.length) syncChefs(lastChefs);
  }

  function syncChefs(chefs: readonly AgentChefSlot[]): void {
    lastChefs = chefs;
    if (!activeTheme) return;
    const isLiving = activeTheme.stage.mode === 'living';
    const seen = new Set<string>();

    for (const slot of chefs) {
      seen.add(slot.id);
      const pos = resolveChefAnchor(slot);
      const existing = chefActors.get(slot.id);
      if (existing) {
        const prevState = existing.state;
        const isBeingDragged = existing.id === draggingChefId && chefDragActive;
        existing.slotKey = pos.slotKey;
        existing.station = slot.station;
        existing.mobility = isLiving ? 'anchored' : resolveMobility(slot);
        existing.baseScale = pos.scale;
        existing.state = slot.state;
        existing.cookingAction = slot.cookingAction;
        if (!isBeingDragged) {
          existing.homeX = pos.x;
          existing.homeY = pos.y;
          existing.homeNode = pos.node;
        }
        if (isLiving) {
          if (!isBeingDragged) {
            existing.baseX = pos.x;
            existing.baseY = pos.y;
          }
          existing.waypoints = [];
        } else if (
          slot.state === 'done' &&
          prevState !== 'done' &&
          existing.mobility !== 'anchored' &&
          activeTheme.zones.pass?.anchors?.length
        ) {
          const passAnchors = activeTheme.zones.pass.anchors;
          const drop = passAnchors[slot.spotIndex % passAnchors.length] ?? passAnchors[0]!;
          const [dx, dy] = normToStage(drop.x, drop.y);
          existing.waypoints = computeWalkPath(existing.baseX, existing.baseY, dx, dy, drop.node);
          existing.walkWait = 3.5;
        }
        continue;
      }

      const root = new THREE.Group();
      root.position.set(pos.x, pos.y, 1);

      if (isLiving) {
        const sheetSpec = activeTheme.spriteSheets?.[slot.species] ?? Object.values(activeTheme.spriteSheets ?? {})[0];
        const rigSpec = !sheetSpec
          ? (activeTheme.animatedCast?.[slot.species] ?? Object.values(activeTheme.animatedCast ?? {})[0])
          : undefined;
        const hasCharacter = Boolean(sheetSpec || rigSpec);

        // Living Diorama mode: contact shadow for animated characters, or warm ambient work-glow for painted hotspots
        const shadow = new THREE.Mesh(
          new THREE.PlaneGeometry(hasCharacter ? 0.92 : 1.55, hasCharacter ? 0.34 : 1.35),
          new THREE.MeshBasicMaterial({
            map: hasCharacter ? shadowTex : workGlowTex,
            transparent: true,
            opacity: hasCharacter ? 0.85 : 0.55,
            depthWrite: false,
            depthTest: false,
          }),
        );
        shadow.position.set(0, hasCharacter ? 0.02 : 0.05, 0);
        shadow.renderOrder = hasCharacter ? 20 : 30;
        root.add(shadow);

        const alertHalo = new THREE.Mesh(
          new THREE.PlaneGeometry(hasCharacter ? 1.35 : 1.65, hasCharacter ? 0.56 : 1.45),
          new THREE.MeshBasicMaterial({ map: alertTex, transparent: true, opacity: 0.78, depthWrite: false, depthTest: false }),
        );
        alertHalo.position.set(0, hasCharacter ? 0.04 : 0.08, 0);
        alertHalo.renderOrder = hasCharacter ? 25 : 35;
        alertHalo.visible = slot.state === 'requires_action' || slot.state === 'error';
        root.add(alertHalo);

        let sprite: THREE.Mesh;
        let sheetMat: THREE.MeshBasicMaterial | undefined;
        if (sheetSpec) {
          const baseH = 1.18;
          const sheetGeo = new THREE.PlaneGeometry(baseH, baseH);
          sheetGeo.translate(0, baseH * 0.464, 0);
          sheetMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(pos.tint),
            transparent: true,
            premultipliedAlpha: true,
            depthWrite: false,
            depthTest: false,
          });
          sprite = new THREE.Mesh(sheetGeo, sheetMat);
          sprite.userData.chefId = slot.id;
          root.add(sprite);
        } else {
          const hitGeo = new THREE.PlaneGeometry(0.92 * pos.scale, (rigSpec ? 1.15 : 1.05) * pos.scale);
          const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false });
          sprite = new THREE.Mesh(hitGeo, hitMat);
          sprite.position.set(0, rigSpec ? 0.52 * pos.scale : 0.08, 0);
          sprite.userData.chefId = slot.id;
          sprite.renderOrder = 40;
          root.add(sprite);
        }

        let rigGroup: THREE.Group | undefined;
        let bodyMesh: THREE.Mesh | undefined;
        let headPivot: THREE.Group | undefined;
        let headMesh: THREE.Mesh | undefined;
        let armPivot: THREE.Group | undefined;
        let armMesh: THREE.Mesh | undefined;

        if (rigSpec) {
          rigGroup = new THREE.Group();
          rigGroup.scale.set(pos.scale * pos.facing, pos.scale, 1);
          root.add(rigGroup);

          const makePart = (relPath: string, targetH: number, anchorY: number, anchorX = 0.5): THREE.Mesh => {
            const geo = new THREE.PlaneGeometry(targetH, targetH);
            geo.translate((0.5 - anchorX) * targetH, (0.5 - anchorY) * targetH, 0);
            const mat = new THREE.MeshBasicMaterial({
              color: new THREE.Color(pos.tint),
              transparent: true,
              depthWrite: false,
              depthTest: false,
            });
            const mesh = new THREE.Mesh(geo, mat);
            const tex = getTexture(themeAssetUrl(relPath), (loaded) => {
              const img = loaded.image as HTMLImageElement | undefined;
              if (img && img.width && img.height) {
                const w = targetH * (img.width / img.height);
                mesh.geometry.dispose();
                const ng = new THREE.PlaneGeometry(w, targetH);
                ng.translate((0.5 - anchorX) * w, (0.5 - anchorY) * targetH, 0);
                mesh.geometry = ng;
              }
            });
            mat.map = tex;
            mat.needsUpdate = true;
            return mesh;
          };

          // 1. Body anchored at feet (y=0)
          bodyMesh = makePart(rigSpec.body, 0.56, 0.04, 0.5);
          rigGroup.add(bodyMesh);

          // 2. Right arm + cooking tool pivoted at the shoulder socket (flipped horizontally so shoulder cut aligns!)
          armPivot = new THREE.Group();
          armPivot.position.set(-0.15, 0.37, 0.05);
          armMesh = makePart(rigSpec.arm, 0.46, 0.34, 0.14);
          armMesh.scale.x = -1;
          armPivot.add(armMesh);
          rigGroup.add(armPivot);

          // 3. Head + chef hat pivoted cleanly at the neck
          headPivot = new THREE.Group();
          headPivot.position.set(0.0, 0.43, 0.1);
          headMesh = makePart(rigSpec.head, 0.62, 0.06, 0.5);
          headPivot.add(headMesh);
          rigGroup.add(headPivot);
        }

        const actor: ChefSpriteActor = {
          id: slot.id,
          slotKey: pos.slotKey,
          species: slot.species,
          station: slot.station,
          mobility: 'anchored',
          state: slot.state,
          cookingAction: slot.cookingAction,
          livingMode: true,
          root,
          sprite,
          shadow,
          alertHalo,
          rigGroup,
          bodyMesh,
          headPivot,
          headMesh,
          armPivot,
          armMesh,
          sheetCols: sheetSpec ? Math.max(1, sheetSpec.cols) : undefined,
          sheetRows: sheetSpec ? Math.max(1, sheetSpec.rows) : undefined,
          sheetFps: sheetSpec?.fps ?? 1.4,
          sheetClock: (slot.id.charCodeAt(0) + slot.spotIndex * 0.7) % 4,
          sheetFrame: -1,
          baseX: pos.x,
          baseY: pos.y,
          homeX: pos.x,
          homeY: pos.y,
          homeNode: pos.node,
          waypoints: [],
          walkBlend: 0,
          stuckTime: 0,
          walkWait: 99,
          baseScale: pos.scale,
          facing: pos.facing,
          phase: (slot.id.charCodeAt(0) + slot.spotIndex * 1.7) % 6.28,
          spriteH: hasCharacter ? 1.12 : 0.62,
        };
        scene.add(root);
        chefActors.set(slot.id, actor);

        if (sheetSpec && sheetMat) {
          const cols = Math.max(1, sheetSpec.cols);
          const rows = Math.max(1, sheetSpec.rows);
          const targetMat = sheetMat;
          getTexture(themeAssetUrl(sheetSpec.src), (loaded) => {
            if (disposed || chefActors.get(slot.id) !== actor) return;
            const clone = loaded.clone();
            clone.colorSpace = THREE.SRGBColorSpace;
            clone.premultiplyAlpha = true;
            clone.generateMipmaps = true;
            clone.minFilter = THREE.LinearMipmapLinearFilter;
            clone.magFilter = THREE.LinearFilter;
            clone.repeat.set(1 / cols, 1 / rows);
            clone.offset.set(0, 1 - 1 / rows);
            clone.needsUpdate = true;
            targetMat.map = clone;
            targetMat.needsUpdate = true;
            actor.sheetTex = clone;
            actor.sheetFrame = 0;
          }, true);
        }
        continue;
      }

      const relSprite = activeTheme.cast[slot.species] ?? Object.values(activeTheme.cast)[0]!;

      // Soft contact shadow directly under the visible shoes on ground layer (renderOrder=20)
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(0.84, 0.30),
        new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, depthTest: false }),
      );
      shadow.position.set(0, 0.01, 0);
      shadow.renderOrder = 20;
      root.add(shadow);

      // Pulsing warm alert halo on floor layer (renderOrder=25)
      const alertHalo = new THREE.Mesh(
        new THREE.PlaneGeometry(1.35, 0.56),
        new THREE.MeshBasicMaterial({ map: alertTex, transparent: true, depthWrite: false, depthTest: false }),
      );
      alertHalo.position.set(0, 0.04, 0);
      alertHalo.renderOrder = 25;
      alertHalo.visible = slot.state === 'requires_action';
      root.add(alertHalo);

      // Character sprite anchored at shoes (offset -0.055*baseH to absorb transparent bottom margin)
      const baseH = 1.22;
      const geo = new THREE.PlaneGeometry(baseH * 0.72, baseH);
      geo.translate(0, baseH * 0.445, 0);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(pos.tint),
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });
      const sprite = new THREE.Mesh(geo, mat);
      sprite.userData.chefId = slot.id;
      root.add(sprite);

      const actor: ChefSpriteActor = {
        id: slot.id,
        slotKey: pos.slotKey,
        species: slot.species,
        station: slot.station,
        mobility: resolveMobility(slot),
        state: slot.state,
        cookingAction: slot.cookingAction,
        livingMode: false,
        root,
        sprite,
        shadow,
        alertHalo,
        baseX: pos.x,
        baseY: pos.y,
        homeX: pos.x,
        homeY: pos.y,
        homeNode: pos.node,
        waypoints: [],
        walkBlend: 0,
        stuckTime: 0,
        walkWait: 1.5 + ((slot.id.charCodeAt(0) + slot.spotIndex * 1.9) % 4.5),
        baseScale: pos.scale,
        facing: pos.facing,
        phase: (slot.id.charCodeAt(0) + slot.spotIndex * 1.7) % 6.28,
        spriteH: baseH,
      };

      const tex = getTexture(themeAssetUrl(relSprite), (loaded) => {
        const img = loaded.image as HTMLImageElement | undefined;
        if (img && img.width && img.height) {
          const aspect = img.width / img.height;
          sprite.geometry.dispose();
          const nextGeo = new THREE.PlaneGeometry(baseH * aspect, baseH);
          nextGeo.translate(0, baseH * 0.445, 0);
          sprite.geometry = nextGeo;
        }
      });
      mat.map = tex;
      mat.needsUpdate = true;

      scene.add(root);
      chefActors.set(slot.id, actor);
    }

    for (const [id, actor] of chefActors) {
      if (!seen.has(id)) {
        disposeChefActor(actor);
        chefActors.delete(id);
      }
    }
  }

  function syncDishes(dishes: readonly ServedDish[]): void {
    lastDishes = dishes;
    if (!activeTheme) return;
    const isLiving = activeTheme.stage.mode === 'living';
    const slots = activeTheme.hubSlots;
    const seen = new Set<string>();

    for (const dish of dishes) {
      seen.add(dish.id);
      const hub = slots[dish.tableSlot % slots.length] ?? slots[0]!;
      const [dx, dy] = normToStage(hub.x, hub.y);
      const existing = dishActors.get(dish.id);
      if (existing) {
        existing.tableSlot = dish.tableSlot;
        existing.baseX = dx;
        existing.baseY = dy;
        existing.root.position.set(dx, dy, 1.5);
        continue;
      }

      const root = new THREE.Group();
      root.position.set(dx, dy, 1.5);

      if (isLiving) {
        // Living Diorama mode: golden clickable shimmer beacon right on the illustrated central table items!
        const glow = new THREE.Mesh(
          new THREE.PlaneGeometry(0.86, 0.54),
          new THREE.MeshBasicMaterial({ map: goldGlowTex, transparent: true, opacity: 0.72, depthWrite: false, depthTest: false }),
        );
        glow.position.set(0, 0, 0);
        root.add(glow);

        const sprite = new THREE.Mesh(
          new THREE.PlaneGeometry(0.76, 0.62),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false }),
        );
        sprite.position.set(0, 0.08, 0);
        sprite.userData.dishId = dish.id;
        root.add(sprite);

        const sparkle = new THREE.Mesh(
          new THREE.PlaneGeometry(0.32, 0.32),
          new THREE.MeshBasicMaterial({ map: goldGlowTex, transparent: true, opacity: 0.95, depthWrite: false, depthTest: false }),
        );
        sparkle.position.set(0, 0.22, 0);
        root.add(sparkle);

        scene.add(root);
        dishActors.set(dish.id, {
          id: dish.id,
          station: dish.station,
          tableSlot: dish.tableSlot,
          root,
          sprite,
          glow,
          sparkle,
          baseX: dx,
          baseY: dy,
          phase: dish.tableSlot * 0.85,
        });
        continue;
      }

      const relImg = activeTheme.deliverables[dish.station] ?? Object.values(activeTheme.deliverables)[0]!;

      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(0.92, 0.44),
        new THREE.MeshBasicMaterial({ map: goldGlowTex, transparent: true, depthWrite: false, depthTest: false }),
      );
      glow.position.set(0, -0.02, 0);
      root.add(glow);

      const dishW = 0.72 * (hub.scale ?? 1);
      const dishH = dishW * 0.68;
      const mat = new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });
      const sprite = new THREE.Mesh(new THREE.PlaneGeometry(dishW, dishH), mat);
      sprite.position.set(0, dishH * 0.36, 0);
      sprite.userData.dishId = dish.id;
      root.add(sprite);

      const sparkle = new THREE.Mesh(
        new THREE.PlaneGeometry(0.24, 0.24),
        new THREE.MeshBasicMaterial({ map: goldGlowTex, transparent: true, depthWrite: false, depthTest: false }),
      );
      sparkle.position.set(0.2, dishH * 0.85, 0);
      root.add(sparkle);

      const tex = getTexture(themeAssetUrl(relImg), (loaded) => {
        const img = loaded.image as HTMLImageElement | undefined;
        if (img && img.width && img.height) {
          const h = dishW / (img.width / img.height);
          sprite.geometry.dispose();
          sprite.geometry = new THREE.PlaneGeometry(dishW, h);
          sprite.position.set(0, h * 0.36, 0);
        }
      });
      mat.map = tex;
      mat.needsUpdate = true;

      scene.add(root);
      dishActors.set(dish.id, {
        id: dish.id,
        station: dish.station,
        tableSlot: dish.tableSlot,
        root,
        sprite,
        glow,
        sparkle,
        baseX: dx,
        baseY: dy,
        phase: dish.tableSlot * 0.85,
      });
    }

    for (const [id, actor] of dishActors) {
      if (!seen.has(id)) {
        disposeActorGroup(actor.root);
        dishActors.delete(id);
      }
    }
  }

  function clearGroupChildren(group: THREE.Group): void {
    while (group.children.length) {
      const child = group.children[0]!;
      group.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments || child instanceof THREE.Line) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
  }

  function rebuildOccludersAndDebug(manifest: ThemePackManifest): void {
    clearGroupChildren(occluderGroup);
    for (const occ of manifest.occluders ?? []) {
      const mat = new THREE.MeshBasicMaterial({
        map: getTexture(themeAssetUrl(occ.src), undefined, true),
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
        depthTest: false,
      });
      const [rx, ry, rw, rh] = occ.rect ?? [0, 0, 1, 1];
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(rw * STAGE_W, rh * STAGE_H), mat);
      const [cx, cy] = normToStage(rx + rw * 0.5, ry + rh * 0.5);
      mesh.position.set(cx, cy, 1.2);
      mesh.renderOrder = normYToOrder(occ.depthY);
      occluderGroup.add(mesh);
    }

    clearGroupChildren(debugGroup);
    if (!debugMode) return;

    // Draw walkGraph edges (green) and nodes (lime)
    if (manifest.walkGraph) {
      const g = manifest.walkGraph;
      const edgeVerts: number[] = [];
      for (const [a, b] of g.edges) {
        const pa = g.nodes[a];
        const pb = g.nodes[b];
        if (!pa || !pb) continue;
        const [ax, ay] = normToStage(pa[0], pa[1]);
        const [bx, by] = normToStage(pb[0], pb[1]);
        edgeVerts.push(ax, ay, 3, bx, by, 3);
      }
      if (edgeVerts.length) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(edgeVerts, 3));
        const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x22c55e, depthTest: false }));
        lines.renderOrder = 1800;
        debugGroup.add(lines);
      }
      for (const [nx, ny] of Object.values(g.nodes)) {
        const [sx, sy] = normToStage(nx, ny);
        const dot = new THREE.Mesh(
          new THREE.CircleGeometry(0.11, 12),
          new THREE.MeshBasicMaterial({ color: 0x86efac, depthTest: false }),
        );
        dot.position.set(sx, sy, 3.1);
        dot.renderOrder = 1810;
        debugGroup.add(dot);
      }
    }

    // Draw 2D obstacle collider footprints (red)
    for (const col of manifest.colliders ?? []) {
      if (col.poly.length < 3) continue;
      const verts: number[] = [];
      for (const [px, py] of col.poly) {
        const [sx, sy] = normToStage(px, py);
        verts.push(sx, sy, 3.15);
      }
      const [fx, fy] = normToStage(col.poly[0]![0], col.poly[0]![1]);
      verts.push(fx, fy, 3.15);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xef4444, depthTest: false }));
      line.renderOrder = 1815;
      debugGroup.add(line);
    }

    // Draw occluder depthY baselines (cyan)
    for (const occ of manifest.occluders ?? []) {
      const [, sy] = normToStage(0.5, occ.depthY);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([-STAGE_W * 0.45, sy, 3.2, STAGE_W * 0.45, sy, 3.2], 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x06b6d4, depthTest: false }));
      line.renderOrder = 1820;
      debugGroup.add(line);
    }

    // Draw station anchors (amber)
    for (const z of Object.values(manifest.zones)) {
      for (const a of z.anchors) {
        const [sx, sy] = normToStage(a.x, a.y);
        const dot = new THREE.Mesh(
          new THREE.CircleGeometry(0.09, 12),
          new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false }),
        );
        dot.position.set(sx, sy, 3.3);
        dot.renderOrder = 1830;
        debugGroup.add(dot);
      }
    }
  }

  function loadTheme(manifest: ThemePackManifest): void {
    activeTheme = manifest;
    buildWalkIndex(manifest);
    scene.background = new THREE.Color(manifest.backgroundHex || '#efe5d5');
    bgMat.map = getTexture(themeAssetUrl(manifest.stage.bg));
    bgMat.needsUpdate = true;
    rebuildOccludersAndDebug(manifest);

    for (const a of chefActors.values()) disposeChefActor(a);
    chefActors.clear();
    for (const d of dishActors.values()) disposeActorGroup(d.root);
    dishActors.clear();

    targetX = 0;
    targetY = 0;
    targetZoom = 1;
    syncChefs(lastChefs);
    syncDishes(lastDishes);
  }

  function focusStation(station: CuisineStationId | 'overview'): void {
    if (station === 'overview' || !activeTheme) {
      targetX = 0;
      targetY = 0;
      targetZoom = 1;
      return;
    }
    const z = activeTheme.zones[station];
    if (!z) return;
    const [fx, fy] = normToStage(z.focus.x, z.focus.y);
    targetX = fx;
    targetY = fy;
    targetZoom = z.focus.zoom;
    clampPan();
  }

  function focusChef(chefId: string): void {
    const actor = chefActors.get(chefId);
    if (!actor) return;
    targetX = actor.baseX;
    targetY = actor.baseY + 0.55;
    targetZoom = 1.85;
    clampPan();
  }

  function focusDish(dishId: string): void {
    const actor = dishActors.get(dishId);
    if (!actor) return;
    targetX = actor.baseX;
    targetY = actor.baseY + 0.15;
    targetZoom = 1.95;
    clampPan();
  }

  function animate(now: number): void {
    if (disposed) return;
    frameId = requestAnimationFrame(animate);
    const dt = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 1 / 60;
    lastNow = now;
    elapsed += dt;

    const damp = 1 - Math.exp(-dt * 8.5);
    camX += (targetX - camX) * damp;
    camY += (targetY - camY) * damp;
    camZoom += (targetZoom - camZoom) * damp;
    camera.position.set(camX, camY, 10);
    camera.zoom = camZoom * baseZoom;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // Update ambient rising steam wisps over stoves
    const steamSpots = activeTheme?.stage.steamSpots ?? [];
    for (let i = 0; i < MAX_STEAM; i++) {
      if (!steamSpots.length) {
        steamPos[i * 3 + 2] = -99;
        continue;
      }
      const spot = steamSpots[i % steamSpots.length]!;
      const [sx, sy] = normToStage(spot.x, spot.y);
      const age = (elapsed * 0.38 + (i / MAX_STEAM) * 2.1) % 1;
      steamPos[i * 3] = sx + Math.sin(age * 5.2 + i) * 0.14;
      steamPos[i * 3 + 1] = sy + age * 0.95;
      steamPos[i * 3 + 2] = 2.0;
    }
    steamAttr.needsUpdate = true;

    // Collect safe walkable floor destinations (walkGraph nodes preferred, fallback to zone anchors)
    const walkNodes = activeTheme?.walkGraph ? Object.entries(activeTheme.walkGraph.nodes) : [];
    const safeAnchorDests: Array<{ x: number; y: number; node?: string }> = [];
    if (activeTheme) {
      for (const z of Object.values(activeTheme.zones)) {
        for (const a of z.anchors) {
          const [sx, sy] = normToStage(a.x, a.y);
          safeAnchorDests.push({ x: sx, y: sy, node: a.node });
        }
      }
    }

    // Update chef sprites with role-based mobility (anchored / local / roaming), walkGraph corridors, & strict foot-Y depth sort
    const actorList = [...chefActors.values()];
    const chefLabels: LabelProjection[] = [];
    for (const actor of actorList) {
      if (actor.livingMode) {
        // Living Diorama animation: sprite sheet / pivoted rig + alert pulse
        actor.root.position.set(actor.baseX, actor.baseY, 1);
        const t = elapsed + actor.phase;
        const glowMat = actor.shadow.material as THREE.MeshBasicMaterial;
        const alertMat = actor.alertHalo.material as THREE.MeshBasicMaterial;

        if (actor.sheetCols && actor.sheetRows) {
          const cols = actor.sheetCols;
          const rows = actor.sheetRows;
          const totalFrames = cols * rows;
          const baseFps = actor.sheetFps ?? 1.4;
          let frame = 0;
          if (actor.state === 'idle') {
            actor.sheetClock = 0;
            frame = 0;
          } else if (totalFrames > 1) {
            const speedMul =
              actor.state === 'thinking'
                ? 0.65
                : actor.state === 'working'
                  ? 1.0
                  : 1.15;
            actor.sheetClock = ((actor.sheetClock ?? 0) + dt * baseFps * speedMul) % totalFrames;
            frame = Math.floor(actor.sheetClock) % totalFrames;
          }
          if (actor.sheetTex && frame !== actor.sheetFrame) {
            const col = frame % cols;
            const row = Math.floor(frame / cols);
            actor.sheetTex.offset.set(col / cols, 1 - (row + 1) / rows);
            actor.sheetFrame = frame;
          }

          // Angular velocity in rad/s (~0.22Hz working / ~0.16Hz calm)
          const isHeld = actor.id === draggingChefId && chefDragActive;
          const breatheRad = actor.state === 'working' || actor.state === 'delegating' ? 1.4 : 1.0;
          const breatheAmp = actor.state === 'working' || actor.state === 'delegating' ? 0.01 : 0.007;
          const squashY = isHeld ? 1 : 1 + Math.sin(t * breatheRad) * breatheAmp;
          const liftScale = isHeld ? 1.06 : 1;
          actor.sprite.position.y = isHeld ? 0.08 : 0;
          actor.sprite.scale.set(actor.baseScale * liftScale * actor.facing * (1 / squashY), actor.baseScale * liftScale * squashY, 1);
          actor.shadow.visible = true;
          actor.shadow.scale.setScalar(actor.baseScale * (isHeld ? 0.85 : 1));

          const [, footNormY] = stageToNorm(actor.baseX, actor.baseY);
          actor.sprite.renderOrder = isHeld ? 1900 : normYToOrder(footNormY);
        } else if (actor.rigGroup && actor.headPivot && actor.armPivot && actor.bodyMesh && actor.headMesh && actor.armMesh) {
          // 60fps modular part animation (body breathes, head nods, arm+tool actively stirs/flips/whisks!)
          let headRot = Math.sin(t * 2.0) * 0.035;
          let headY = 0.43 + Math.sin(t * 2.0) * 0.008;
          let armRot = -0.18 + Math.sin(t * 1.8) * 0.04;
          let armY = 0.37;
          let bodySquashY = 1 + Math.sin(t * 2.2) * 0.015;

          if (actor.state === 'working') {
            const vigorous = actor.cookingAction === 'simmer' || actor.cookingAction === 'sear';
            const freq = vigorous ? 6.2 : 8.5;
            armRot = Math.sin(t * freq) * (vigorous ? 0.36 : 0.26);
            armY = 0.37 + Math.cos(t * freq) * 0.028;
            headRot = Math.sin(t * freq * 0.5) * 0.08;
            headY = 0.43 + Math.abs(Math.sin(t * freq)) * 0.018;
            bodySquashY = 1 + Math.sin(t * freq) * 0.022;
          } else if (actor.state === 'thinking') {
            headRot = Math.sin(t * 2.4) * 0.095;
            armRot = -0.05 + Math.sin(t * 2.4) * 0.08;
          } else if (actor.state === 'delegating' || actor.state === 'done') {
            armRot = 0.25 + Math.sin(t * 7.5) * 0.34;
            headRot = Math.sin(t * 3.8) * 0.08;
            headY = 0.43 + Math.abs(Math.sin(t * 7.5)) * 0.024;
          } else if (actor.state === 'requires_action') {
            armRot = 0.32 + Math.sin(t * 8.0) * 0.22;
            headY = 0.43 + Math.abs(Math.sin(t * 6.0)) * 0.036;
          } else if (actor.state === 'error') {
            headRot = Math.sin(t * 18.0) * 0.08;
            armRot = 0.15 + Math.sin(t * 14.0) * 0.22;
          }

          actor.rigGroup.scale.set(actor.baseScale * actor.facing, actor.baseScale, 1);
          actor.bodyMesh.scale.set(1 / bodySquashY, bodySquashY, 1);
          actor.headPivot.position.y = headY;
          actor.headPivot.rotation.z = headRot;
          actor.armPivot.position.y = armY;
          actor.armPivot.rotation.z = armRot;
          actor.shadow.visible = true;
          actor.shadow.scale.setScalar(actor.baseScale);

          const [, footNormY] = stageToNorm(actor.baseX, actor.baseY);
          const baseOrder = normYToOrder(footNormY);
          actor.bodyMesh.renderOrder = baseOrder;
          actor.armMesh.renderOrder = baseOrder + 1;
          actor.headMesh.renderOrder = baseOrder + 2;
        } else {
          if (actor.state === 'thinking') {
            glowMat.map = thinkGlowTex;
            glowMat.opacity = 0.42 + Math.sin(t * 2.6) * 0.16;
            actor.shadow.visible = true;
          } else if (actor.state === 'working' || actor.state === 'delegating') {
            glowMat.map = workGlowTex;
            glowMat.opacity = 0.52 + Math.sin(t * 4.2) * 0.20;
            actor.shadow.visible = true;
          } else if (actor.state === 'done') {
            glowMat.map = goldGlowTex;
            glowMat.opacity = 0.62 + Math.sin(t * 5.0) * 0.22;
            actor.shadow.visible = true;
          } else {
            actor.shadow.visible = false;
          }
          const auraScale = actor.baseScale * (0.94 + Math.sin(t * 3.0) * 0.08);
          actor.shadow.scale.set(auraScale, auraScale, 1);
        }

        const isAlert = actor.state === 'requires_action' || actor.state === 'error';
        actor.alertHalo.visible = isAlert;
        if (isAlert) {
          alertMat.map = actor.state === 'error' ? errorTex : alertTex;
          const pulse = actor.baseScale * (1.0 + Math.sin(elapsed * 5.5) * 0.16);
          actor.alertHalo.scale.set(pulse, pulse, 1);
        }


        proj.set(actor.baseX, actor.baseY + actor.spriteH * actor.baseScale + 0.05, 1).project(camera);
        chefLabels.push({
          id: actor.id,
          x: (proj.x + 1) * 0.5 * width,
          y: (1 - proj.y) * 0.5 * height,
          visible: proj.z < 1 && Math.abs(proj.x) <= 1.03 && Math.abs(proj.y) <= 1.03,
        });
        continue;
      }

      actor.walkWait -= dt;
      if (actor.walkWait <= 0 && actor.waypoints.length === 0 && (walkNodes.length > 1 || safeAnchorDests.length > 1)) {
        if (actor.mobility === 'anchored' || actor.state === 'requires_action') {
          // Anchored specialists stay faithfully at their post (return home if ever displaced)
          if (Math.hypot(actor.baseX - actor.homeX, actor.baseY - actor.homeY) > 0.12) {
            actor.waypoints = computeWalkPath(actor.baseX, actor.baseY, actor.homeX, actor.homeY, actor.homeNode);
          }
          actor.walkWait = 5.0 + Math.random() * 4.0;
        } else if (actor.mobility === 'local' || actor.state === 'working' || actor.state === 'delegating') {
          // Local staff patrol only between their home post and 1-hop adjacent corridor nodes
          const awayFromHome = Math.hypot(actor.baseX - actor.homeX, actor.baseY - actor.homeY) > 0.28;
          if (awayFromHome) {
            actor.waypoints = computeWalkPath(actor.baseX, actor.baseY, actor.homeX, actor.homeY, actor.homeNode);
          } else if (walkNodes.length > 0) {
            const [hnx, hny] = stageToNorm(actor.homeX, actor.homeY);
            const homeNodeId = actor.homeNode ?? nearestWalkNode(hnx, hny);
            const neighbors = homeNodeId ? (walkAdj.get(homeNodeId) ?? []).map((e) => e.to) : [];
            const pickId = neighbors.length ? neighbors[Math.floor(Math.random() * neighbors.length)]! : homeNodeId;
            if (pickId && activeTheme?.walkGraph?.nodes[pickId]) {
              const [pnx, pny] = activeTheme.walkGraph.nodes[pickId]!;
              const [px, py] = normToStage(pnx, pny);
              actor.waypoints = computeWalkPath(actor.baseX, actor.baseY, px, py, pickId);
            }
          }
          actor.walkWait = 3.5 + Math.random() * 4.0;
        } else {
          // Roaming runners / coordinators stroll across open-floor walkGraph corridors around the hall
          if (walkNodes.length > 0) {
            const [nodeId, [pnx, pny]] = walkNodes[Math.floor(Math.random() * walkNodes.length)]!;
            const [px, py] = normToStage(pnx, pny);
            actor.waypoints = computeWalkPath(actor.baseX, actor.baseY, px, py, nodeId);
          } else if (safeAnchorDests.length > 0) {
            const dest = safeAnchorDests[Math.floor(Math.random() * safeAnchorDests.length)]!;
            actor.waypoints = computeWalkPath(actor.baseX, actor.baseY, dest.x, dest.y, dest.node);
          }
          actor.walkWait = 2.8 + Math.random() * 3.8;
        }
      }

      let isWalking = false;
      const prevX = actor.baseX;
      const prevY = actor.baseY;
      if (actor.waypoints.length > 0) {
        const [wx, wy] = actor.waypoints[0]!;
        const dx = wx - actor.baseX;
        const dy = wy - actor.baseY;
        const dist = Math.hypot(dx, dy);
        if (dist <= 0.05) {
          actor.baseX = wx;
          actor.baseY = wy;
          actor.waypoints.shift();
          actor.stuckTime = 0;
        } else {
          isWalking = true;
          // Smooth ramp-up / ramp-down walking speed (calm miniature stroll, no sudden jerks)
          const cruiseSpeed = actor.state === 'done' ? 1.15 : 0.82;
          const speed = cruiseSpeed * (0.45 + 0.55 * actor.walkBlend) * Math.min(1, dist / 0.35 + 0.25);
          const step = Math.min(dist, speed * dt);
          actor.baseX += (dx / dist) * step;
          actor.baseY += (dy / dist) * step;
          if (Math.abs(dx) > 0.03) actor.facing = dx > 0 ? 1 : -1;
        }
      }

      // Lightweight 2D polygon collider enforcement: feet can NEVER enter furniture or wall footprints
      const colliders = activeTheme?.colliders;
      if (colliders?.length) {
        let [fnx, fny] = stageToNorm(actor.baseX, actor.baseY);
        let pushed = false;
        for (const col of colliders) {
          if (col.poly.length >= 3 && pointInPoly(fnx, fny, col.poly)) {
            [fnx, fny] = pushOutOfPoly(fnx, fny, col.poly);
            pushed = true;
          }
        }
        if (pushed) {
          const [sx, sy] = normToStage(fnx, fny);
          actor.baseX = sx;
          actor.baseY = sy;
        }
      }

      // Stuck-guard: if a waypoint is blocked by a collider edge for >0.55s, drop it cleanly so actors never jitter
      if (isWalking) {
        const moved = Math.hypot(actor.baseX - prevX, actor.baseY - prevY);
        if (moved < 0.008 * (dt * 60)) {
          actor.stuckTime += dt;
          if (actor.stuckTime > 0.55) {
            actor.waypoints.shift();
            actor.stuckTime = 0;
          }
        } else {
          actor.stuckTime = 0;
        }
      } else {
        actor.stuckTime = 0;
      }

      actor.walkBlend += ((isWalking ? 1 : 0) - actor.walkBlend) * (1 - Math.exp(-dt * 9));
      actor.root.position.set(actor.baseX, actor.baseY, 1);

      const t = elapsed + actor.phase;
      // Calm, grounded miniature animations (no bouncy jumping!)
      let bobY = 0;
      let squashX = 1;
      let squashY = 1 + Math.sin(t * 2.1) * 0.012; // subtle idle breathing
      let tilt = Math.sin(t * 1.4) * 0.01;

      if (actor.walkBlend > 0.02) {
        const w = actor.walkBlend;
        // Gentle footstep cadence (max lift 0.028 instead of 0.11 jumping) + cozy side-to-side waddle
        bobY = Math.abs(Math.sin(t * 7.2)) * 0.028 * w;
        squashY = 1 + Math.sin(t * 14.4) * 0.015 * w;
        squashX = 1 / squashY;
        tilt = Math.sin(t * 7.2) * 0.042 * w;
      } else if (actor.state === 'working' || actor.state === 'delegating') {
        bobY = Math.abs(Math.sin(t * 4.4)) * 0.018;
        squashY = 1 + Math.sin(t * 8.8) * 0.016;
        squashX = 1 / squashY;
        tilt = Math.sin(t * 4.4) * 0.025;
      } else if (actor.state === 'requires_action') {
        bobY = Math.abs(Math.sin(t * 4.0)) * 0.045;
        tilt = Math.sin(t * 8.0) * 0.035;
      } else if (actor.state === 'thinking') {
        squashY = 1 + Math.sin(t * 2.4) * 0.016;
        tilt = Math.sin(t * 1.6) * 0.022;
      } else if (actor.state === 'error') {
        tilt = Math.sin(t * 16) * 0.045;
      }

      actor.sprite.position.y = bobY;
      actor.sprite.scale.set(actor.baseScale * actor.facing * squashX, actor.baseScale * squashY, 1);
      actor.sprite.rotation.z = tilt;
      actor.shadow.scale.set(actor.baseScale * (1 - bobY * 0.6), actor.baseScale * (1 - bobY * 0.6), 1);

      actor.alertHalo.visible = actor.state === 'requires_action';
      if (actor.alertHalo.visible) {
        const pulse = 1 + Math.sin(elapsed * 6) * 0.14;
        actor.alertHalo.scale.set(actor.baseScale * pulse, actor.baseScale * pulse, 1);
      }

      // Deterministic depth order strictly from foot Y (never bobY); shadows remain on floor layer 20
      const [, footNormY] = stageToNorm(actor.baseX, actor.baseY);
      actor.sprite.renderOrder = normYToOrder(footNormY);

      proj.set(actor.baseX, actor.baseY + actor.spriteH * actor.baseScale + 0.08, 1).project(camera);
      chefLabels.push({
        id: actor.id,
        x: (proj.x + 1) * 0.5 * width,
        y: (1 - proj.y) * 0.5 * height,
        visible: proj.z < 1 && Math.abs(proj.x) <= 1.03 && Math.abs(proj.y) <= 1.03,
      });
    }

    // Gentle 2D anti-overlap stagger for chef labels, then unified top-bar clamp
    const visChefs = chefLabels.filter((l) => l.visible).sort((a, b) => a.x - b.x);
    for (let i = 0; i < visChefs.length; i++) {
      const cur = visChefs[i]!;
      cur.y = Math.max(74, cur.y);
      for (let j = i - 1; j >= 0; j--) {
        const prev = visChefs[j]!;
        if (cur.x - prev.x > 124) break;
        if (Math.abs(cur.y - prev.y) < 26) {
          cur.y = prev.y > 104 ? prev.y - 27 : prev.y + 27;
        }
      }
      cur.y = Math.max(74, cur.y);
    }

    // Update completed deliverables on central table (sorted just above central table occluder, behind foreground actors)
    const dishLabels: LabelProjection[] = [];
    for (const d of dishActors.values()) {
      const pulse = 1 + Math.sin(elapsed * 3.4 + d.phase) * 0.1;
      d.glow.scale.set(pulse, pulse, 1);
      d.sparkle.scale.setScalar(0.75 + Math.sin(elapsed * 5.2 + d.phase) * 0.35);
      const dishDepthY = activeTheme?.hubDepthY ?? stageToNorm(d.baseX, d.baseY)[1];
      const depthOrder = normYToOrder(dishDepthY) + 4;
      d.glow.renderOrder = depthOrder - 1;
      d.sprite.renderOrder = depthOrder;
      d.sparkle.renderOrder = depthOrder + 1;

      proj.set(d.baseX, d.baseY + 0.52, 1.5).project(camera);
      dishLabels.push({
        id: d.id,
        x: (proj.x + 1) * 0.5 * width,
        y: (1 - proj.y) * 0.5 * height,
        visible: proj.z < 1 && Math.abs(proj.x) <= 1.03 && Math.abs(proj.y) <= 1.03,
      });
    }
    const visDishes = dishLabels.filter((l) => l.visible).sort((a, b) => a.x - b.x);
    for (let i = 0; i < visDishes.length; i++) {
      const cur = visDishes[i]!;
      cur.y = Math.max(74, cur.y);
      for (let j = i - 1; j >= 0; j--) {
        const prev = visDishes[j]!;
        if (cur.x - prev.x > 112) break;
        if (Math.abs(cur.y - prev.y) < 25) {
          cur.y = prev.y > 104 ? prev.y - 26 : prev.y + 26;
        }
      }
      cur.y = Math.max(74, cur.y);
    }

    callbacks.onLabels(chefLabels, dishLabels);
    renderer.render(scene, camera);
  }
  frameId = requestAnimationFrame(animate);

  return {
    loadTheme,
    syncChefs,
    syncChefPositions,
    syncDishes,
    focusStation,
    focusChef,
    focusDish,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frameId);
      ro.disconnect();
      for (const a of chefActors.values()) disposeChefActor(a);
      for (const d of dishActors.values()) disposeActorGroup(d.root);
      clearGroupChildren(occluderGroup);
      clearGroupChildren(debugGroup);
      for (const t of textureCache.values()) t.tex.dispose();
      shadowTex.dispose();
      goldGlowTex.dispose();
      workGlowTex.dispose();
      thinkGlowTex.dispose();
      alertTex.dispose();
      errorTex.dispose();
      steamTex.dispose();
      bgGeo.dispose();
      bgMat.dispose();
      steamGeo.dispose();
      steamMat.dispose();
      renderer.dispose();
    },
  };
}
