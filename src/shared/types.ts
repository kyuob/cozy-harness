export type CuisineStationId =
  | 'korean'
  | 'western'
  | 'mexican'
  | 'southeast'
  | 'chinese'
  | 'japanese'
  | 'pass';

export type AgentProvider = 'claude' | 'codex' | 'antigravity' | 'gemini' | 'custom';

export type ChefSpecies = 'cat' | 'fox' | 'bunny' | 'dog' | 'bear' | 'redpanda' | 'otter';

export type ActivityState =
  | 'idle'
  | 'thinking'
  | 'working'
  | 'requires_action'
  | 'delegating'
  | 'done'
  | 'error';

export type CookingAction =
  | 'prep'
  | 'sear'
  | 'simmer'
  | 'plate'
  | 'expedite'
  | 'taste'
  | 'rest';

/** live = real agent sessions only (default); demo = simulated staff only. */
export type HarnessMode = 'live' | 'demo';

export interface StationMeta {
  id: CuisineStationId;
  scale: 'large' | 'medium-large' | 'medium' | 'compact' | 'center';
  name: { ko: string; en: string };
  dishes: { ko: string; en: string };
  accentHex: string;
  position: [number, number, number];
  chefSpots: readonly [number, number, number][]; // [x, z, yaw]
}

export interface SessionDetail {
  request?: string;
  activity?: string;
  report?: string;
}

export interface AgentChefSlot {
  detail?: SessionDetail;
  id: string;
  name: string;
  provider: AgentProvider;
  species: ChefSpecies;
  furColor: number;
  accentColor: number;
  apronColor: number;
  station: CuisineStationId;
  spotIndex: number;
  parentId: string | null;
  state: ActivityState;
  cookingAction: CookingAction;
  currentTool: string | null;
  summary: string;
  cwd: string | null;
  runningMs: number;
  stateStartedAt: number;
  lastEventAt: number;
  synthetic?: boolean;
}

export interface KitchenEventLog {
  id: string;
  timestamp: number;
  chefId: string;
  chefName: string;
  provider: AgentProvider;
  station: CuisineStationId;
  state: ActivityState;
  message: string;
  synthetic?: boolean;
}

export interface ThemeZoneAnchor {
  x: number; // normalized 0..1 across stage width
  y: number; // normalized 0..1 across stage height (from top)
  scale?: number;
  facing?: 'left' | 'right';
  lightTint?: string; // hex tint e.g. '#fff6e8'
  node?: string; // optional explicit walkGraph node id
}

export interface ThemeOccluder {
  id: string;
  src: string; // transparent WebP/PNG relative to theme dir (full-canvas or cropped to rect)
  depthY: number; // normalized 0..1 floor baseline Y
  rect?: [number, number, number, number]; // optional normalized [x, y, w, h] crop region
  depthLine?: Array<[number, number]>; // optional polyline for diagonal furniture
}

export interface ThemeWalkGraph {
  nodes: Record<string, [number, number]>; // nodeId -> [normX, normY] on open floor
  edges: Array<[string, string]>; // bidirectional walkable floor corridors
}

export interface ThemeCollider {
  id: string;
  poly: Array<[number, number]>; // closed 2D polygon in normalized 0..1 stage coords (furniture/wall footprint)
}

export interface SpriteSheetFrames {
  src: string;
  cols: number;
  rows: number;
  fps?: number;
}

export interface SpriteSheetSpec extends SpriteSheetFrames {
  /** Optional per-state sheets (e.g. thinking, requires_action, done). Missing states fall back to the base sheet. */
  states?: Partial<Record<ActivityState, SpriteSheetFrames>>;
}

export interface ThemePackManifest {
  schemaVersion: 1;
  id: string;
  icon: string;
  name: { ko: string; en: string };
  brandTitle: string;
  servedHint: { ko: string; en: string };
  backgroundHex: string;
  revision?: string; // computed by the server from theme.json + stage bg contents (not authored)
  stage: {
    bg: string;
    aspect: number; // width / height, e.g. 16/9
    mode?: 'living' | 'sprites'; // 'living' = integrated artwork hotspots + live FX; 'sprites' = movable cast sprites
    steamSpots?: Array<{ x: number; y: number }>;
  };
  occluders?: ThemeOccluder[];
  colliders?: ThemeCollider[];
  walkable?: Array<Array<[number, number]>>; // open-floor polygons (normalized); drag drops snap into floor minus colliders
  hubDepthY?: number; // baseline Y of central table so deliverables sort above table but behind foreground actors
  walkGraph?: ThemeWalkGraph;
  zones: Record<CuisineStationId, {
    label: { ko: string; en: string; shortKo: string; shortEn: string };
    focus: { x: number; y: number; zoom: number };
    anchors: ThemeZoneAnchor[];
  }>;
  hubSlots: Array<{ x: number; y: number; scale?: number }>;
  cast: Record<string, string>; // species -> relative sprite path
  spriteSheets?: Record<string, SpriteSheetSpec>; // optional whole-body multi-frame sprite sheets (e.g. 2x2 cooking loops)
  deliverables: Record<string, string>; // stationId -> relative sprite path
}

export interface OrderTicket {
  id: string;
  title: string;
  provider?: AgentProvider;
  station: CuisineStationId;
  cwd?: string | null;
  prompt?: string | null;
  createdAt: number;
  synthetic?: boolean;
}

export interface VerificationCheck {
  name: string;
  status: 'passed' | 'failed' | 'stale';
}

export interface ServedDish {
  detail?: SessionDetail;
  taskId?: string;
  checks?: VerificationCheck[];
  id: string;
  chefId: string;
  chefName: string;
  provider: AgentProvider;
  station: CuisineStationId;
  dishTitle: string;
  summary: string;
  completedAt: number;
  runningMs: number;
  tableSlot: number;
  cwd?: string | null;
  branch?: string | null;
  changedFiles?: string[];
  toolsUsed?: string[];
  vscodeUri?: string | null;
  synthetic?: boolean;
}

export interface ChefPosition {
  x: number; // normalized 0..1 across stage width
  y: number; // normalized 0..1 across stage height (from top)
  rev?: string; // theme revision at save time; a mismatch means the art/anchors changed and the position is stale
}

export type ChefPositionMap = Record<string, Record<string, ChefPosition>>;

export interface KitchenSnapshot {
  mode: HarnessMode;
  now: number;
  chefs: AgentChefSlot[];
  orders: OrderTicket[];
  servedDishes: ServedDish[];
  events: KitchenEventLog[];
  chefPositions?: ChefPositionMap;
  stats: {
    activeCount: number;
    cookingCount: number;
    waitingCount: number;
    orderCount: number;
    servedCount: number;
    liveCount: number;
    demoCount: number;
  };
}

export interface HarnessHookEvent {
  detail?: SessionDetail;
  taskId?: string;
  checks?: VerificationCheck[];
  sessionId: string;
  provider?: AgentProvider;
  name?: string;
  parentId?: string | null;
  cwd?: string | null;
  station?: CuisineStationId;
  kind:
    | 'session_start'
    | 'turn_start'
    | 'tool_start'
    | 'tool_end'
    | 'requires_action'
    | 'delegate'
    | 'turn_end'
    | 'error'
    | 'session_end';
  toolName?: string;
  summary?: string;
  timestamp?: number;
}

export const STATIONS: readonly StationMeta[] = [
  {
    id: 'korean',
    scale: 'large',
    name: { ko: '한식 라이브 키친', en: 'Korean Live Kitchen' },
    dishes: { ko: '불고기 · 돌솥비빔밥 · 찌개 · 반찬', en: 'Bulgogi · Bibimbap · Jjigae · Banchan' },
    accentHex: '#d9534f',
    position: [-9.2, 0, -7.2],
    chefSpots: [[-11.2, -5.6, 0.25], [-8.8, -5.5, 0.0], [-6.6, -5.6, -0.25]],
  },
  {
    id: 'western',
    scale: 'large',
    name: { ko: '양식 조식·그릴 키친', en: 'Western Breakfast & Grill' },
    dishes: { ko: '오믈렛 · 스테이크 · 파스타 · 크루아상', en: 'Omelette · Steak · Pasta · Croissant' },
    accentHex: '#e0a94c',
    position: [9.2, 0, -7.2],
    chefSpots: [[6.6, -5.6, 0.25], [8.8, -5.5, 0.0], [11.2, -5.6, -0.25]],
  },
  {
    id: 'mexican',
    scale: 'medium-large',
    name: { ko: '멕시코 타코·그릴 바', en: 'Mexican Taco & Comal Bar' },
    dishes: { ko: '알파스토르 타코 · 파히타 · 과카몰리', en: 'Al Pastor Tacos · Fajitas · Guacamole' },
    accentHex: '#e67e22',
    position: [-10.8, 0, 4.4],
    chefSpots: [[-8.6, 3.0, 1.45], [-8.6, 5.7, 1.7]],
  },
  {
    id: 'southeast',
    scale: 'medium',
    name: { ko: '동남아·태국 누들 키친', en: 'Thai & SE Asian Noodle Bar' },
    dishes: { ko: '팟타이 · 똠얌꿍 · 쌀국수 · 사테', en: 'Pad Thai · Tom Yum · Pho · Satay' },
    accentHex: '#2ecc71',
    position: [10.8, 0, 4.4],
    chefSpots: [[8.7, 3.1, -1.45], [8.7, 5.6, -1.7]],
  },
  {
    id: 'chinese',
    scale: 'compact',
    name: { ko: '중식 딤섬·웍 코너', en: 'Chinese Wok & Dim Sum' },
    dishes: { ko: '딤섬 · 볶음밥 · 마라 웍', en: 'Dim Sum · Fried Rice · Wok' },
    accentHex: '#c0392b',
    position: [-3.0, 0, -10.8],
    chefSpots: [[-3.0, -9.1, 0.0]],
  },
  {
    id: 'japanese',
    scale: 'compact',
    name: { ko: '일식 스시·오마카세 코너', en: 'Japanese Sushi Counter' },
    dishes: { ko: '초밥 · 사시미 · 우동', en: 'Nigiri · Sashimi · Udon' },
    accentHex: '#5dade2',
    position: [3.0, 0, -10.8],
    chefSpots: [[3.0, -9.1, 0.0]],
  },
  {
    id: 'pass',
    scale: 'center',
    name: { ko: '중앙 호텔 뷔페 · 패스', en: 'Grand Buffet & Chef Pass' },
    dishes: { ko: '총괄 셰프 배차 · 라이브 서빙', en: 'Lead Chef Dispatch · Live Buffet' },
    accentHex: '#f4d03f',
    position: [0, 0, 0.8],
    chefSpots: [[0, 3.3, Math.PI], [-2.4, 3.3, Math.PI - 0.25], [2.4, 3.3, Math.PI + 0.25]],
  },
];

export const STATION_BY_ID = new Map<CuisineStationId, StationMeta>(
  STATIONS.map((s) => [s.id, s]),
);

export const COUNCIL_AGENTS = ['codex', 'claude', 'agy'] as const;
export type CouncilAgent = typeof COUNCIL_AGENTS[number];
export type CouncilPhase = 'answer' | 'feedback' | 'synthesis';
export interface CouncilRequest {
  language?: 'ko' | 'en';
  workspacePath?: string;
  prompt: string;
  mode?: 'fast' | 'debate';
  agents?: CouncilAgent[];
  moderator?: CouncilAgent;
  demo?: boolean;
}
export interface CouncilSpeech {
  agent: CouncilAgent;
  phase: CouncilPhase;
  thinking: boolean;
  bubble: string;
  text: string;
}
export interface CouncilRun extends Required<Omit<CouncilRequest, 'workspacePath' | 'language'>> {
  language?: 'ko' | 'en';
  workspaceName?: string;
  contextFiles?: string[];
  requestedFiles?: string[];
  runId: string;
  state: 'running' | 'completed' | 'cancelled' | 'failed';
  speeches: CouncilSpeech[];
  error?: string;
}
export interface CouncilStatus {
  workspaces: Array<{ id: string; name: string; path: string }>;
  agents: { id: CouncilAgent; available: boolean; cli: CouncilAgent | 'gemini' | null }[];
  activeRun: CouncilRun | null;
  lastRun: CouncilRun | null;
}
export interface CouncilEvent {
  run: CouncilRun;
  speech?: CouncilSpeech;
}
