import {onWindows,localDrive,workerEnvironment} from './windows.ts';
import {watchWsl} from './wsl.ts';
import { Consent } from './consent.ts';
import { connected, demoOnly } from './connections.ts';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join, resolve, sep } from 'node:path';
import type { ServerWebSocket } from 'bun';
import {
  STATION_BY_ID,
  type AgentProvider,
  type CuisineStationId,
  type CouncilRequest,
  type HarnessHookEvent,
  type HarnessMode,
  type ThemePackManifest,
} from '../shared/types.ts';
import { CouncilBusy, CouncilManager } from './council.ts';
import { KitchenHarnessState } from './fsm.ts';
import { loadPersistedState, savePersistedState } from './persistence.ts';
import { DemoKitchenSimulator, LocalSessionWatcher } from './sources.ts';
import { themeRevision } from './theme-revision.ts';
import { dashboardPort } from './port.ts';
import { ROOT_DIR } from './paths.ts';
import { workspaceResponse, workspaces } from './workspace.ts';

const windowsHost = process.env.COZY_WINDOWS_DESKTOP === '1' && !!process.env.COZY_APP_ACCESS;
const linuxHost = process.platform === 'linux' && process.env.COZY_LINUX_DESKTOP === '1' && !!process.env.COZY_APP_ACCESS;
const isolatedDesktop = windowsHost || linuxHost;
let PORT = isolatedDesktop ? 0 : dashboardPort();
const HOST = process.env.HOST ?? '127.0.0.1';
const PUBLIC_DIR = resolve(join(ROOT_DIR, 'public'));
const THEMES_DIR = resolve(join(ROOT_DIR, 'themes'));
const MAX_BODY_BYTES = 16_384;

const VALID_KINDS = new Set<HarnessHookEvent['kind']>([
  'session_start', 'turn_start', 'tool_start', 'tool_end',
  'requires_action', 'delegate', 'turn_end', 'error', 'session_end',
]);
const VALID_PROVIDERS = new Set<AgentProvider>(['claude', 'codex', 'antigravity', 'gemini', 'custom']);
const VALID_DEMO_KINDS = new Set(['requires_action', 'delegate', 'done', 'error'] as const);
const ALLOWED_THEME_EXTS = new Set(['.json', '.webp', '.png', '.jpg', '.jpeg']);

function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

function isAllowedHost(req: Request): boolean {
  const host = req.headers.get('host');
  if (!host) return true;
  const hostname = host.replace(/:\d+$/, '').toLowerCase();
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

async function readJsonBody<T>(req: Request): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const ct = req.headers.get('content-type') ?? '';
  if (!ct.toLowerCase().includes('application/json')) {
    return { ok: false, status: 415, error: 'Content-Type must be application/json' };
  }
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: 'Payload too large' };
  }
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: 'Payload too large' };
  }
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON payload' };
  }
}

export function discoverThemePacks(themesDir = THEMES_DIR): ThemePackManifest[] {
  if (!existsSync(themesDir)) return [];
  const packs: ThemePackManifest[] = [];
  for (const dirName of readdirSync(themesDir).sort()) {
    if (!/^[a-z0-9_-]{1,32}$/.test(dirName)) continue;
    const manifestPath = resolve(themesDir, dirName, 'theme.json');
    if (!manifestPath.startsWith(themesDir + sep) || !existsSync(manifestPath)) continue;
    try {
      const raw = readFileSync(manifestPath);
      const parsed = JSON.parse(raw.toString('utf8')) as ThemePackManifest;
      if (parsed?.schemaVersion === 1 && parsed.id === dirName && parsed.stage?.bg) {
        parsed.revision = themeRevision(resolve(themesDir, dirName), raw, parsed.stage.bg);
        packs.push(parsed);
      }
    } catch {
      // Skip malformed theme pack manifests safely.
    }
  }
  const PREFERRED_ORDER = ['buffet', 'coworking', 'airport', 'studio', 'library'];
  packs.sort((a, b) => {
    const ia = PREFERRED_ORDER.indexOf(a.id);
    const ib = PREFERRED_ORDER.indexOf(b.id);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.id.localeCompare(b.id);
  });
  return packs;
}

const state = new KitchenHarnessState();
if (demoOnly) state.setMode("demo");
else state.hydrate(loadPersistedState());

const consent = new Consent();
const appAccess = process.env.COZY_APP_ACCESS;
const clients = new Set<ServerWebSocket<unknown>>();

function persistAndBroadcast(): void {
  if (!demoOnly) savePersistedState(state.exportPersisted());
  broadcast();
}

function broadcast(): void {
  if (!clients.size) return;
  const payload = JSON.stringify({ type: 'snapshot', data: state.snapshot() });
  for (const ws of clients) {
    try {
      ws.send(payload);
    } catch {
      clients.delete(ws);
    }
  }
}

const watcher = new LocalSessionWatcher(state, persistAndBroadcast);
const simulator = new DemoKitchenSimulator(state, broadcast);


const chosenDesktopFolders = new Set<string>();
const COUNCIL_WORKSPACES_FILE = join(homedir(), '.cozy-harness', 'council-workspaces.json');

function loadSavedCouncilWorkspaces(): string[] {
  try {
    const parsed = JSON.parse(readFileSync(COUNCIL_WORKSPACES_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
  } catch { return []; }
}

function saveCouncilWorkspace(dir: string): void {
  const existing = loadSavedCouncilWorkspaces().filter(p => p !== dir);
  const next = [dir, ...existing].slice(0, 12);
  mkdirSync(join(homedir(), '.cozy-harness'), { recursive: true, mode: 0o700 });
  writeFileSync(COUNCIL_WORKSPACES_FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
}

function discoverCouncilWorkspaces() {
  if (demoOnly) return [];
  const home = homedir();
  const seen = new Set<string>();
  const list: Array<{ id: string; name: string; path: string }> = [];
  const add = (rawPath: string, requireProjectMarker = false) => {
    if (!rawPath || rawPath === '/' || rawPath === home) return;
    try {
      const real = realpathSync(rawPath);
      if (real === '/' || real === home || seen.has(real)) return;
      if (requireProjectMarker && !existsSync(join(real, '.git')) && !existsSync(join(real, 'package.json'))) return;
      seen.add(real);
      list.push({ id: real, name: basename(real) || real, path: real });
    } catch { /* ignore missing/inaccessible paths */ }
  };
  if(onWindows || linuxHost){
    for(const p of chosenDesktopFolders) {
      try {if((linuxHost || localDrive(p)) && realpathSync(p)===p)add(p);}catch{/* removed */}
    }
    return list;
  }
  for (const w of workspaces(state.snapshot(Date.now(), 'live').chefs)) add(w.path, false);
  for (const p of loadSavedCouncilWorkspaces()) add(p, false);
  add(process.cwd(), true);
  return list.slice(0, 15);
}

function broadcastCouncilStatus() {
  const data = encoder.encode(`event: status\ndata: ${JSON.stringify(council.status())}\n\n`);
  for (const stream of streams) {
    try { stream.enqueue(data); } catch { streams.delete(stream); }
  }
}

const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
const encoder = new TextEncoder();
const council = new CouncilManager(event => {
  const data = encoder.encode(`event: council\ndata: ${JSON.stringify(event)}\n\n`);
  for (const stream of streams) {
    try { stream.enqueue(data); } catch { streams.delete(stream); }
  }
}, 2400, discoverCouncilWorkspaces);

function councilStream() {
  let stream: ReadableStreamDefaultController<Uint8Array>;
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
      streams.add(stream);
      stream.enqueue(encoder.encode(`event: status\ndata: ${JSON.stringify(council.status())}\n\n`));
    },
    cancel() { streams.delete(stream); },
  }), { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } });
}

const listen = () => Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req, srv) {
    if (!isAllowedHost(req) || !isAllowedOrigin(req)) {
      return Response.json({ ok: false, error: 'Forbidden origin or host' }, { status: 403 });
    }

    const url = new URL(req.url);
    const hook = url.pathname === '/api/hook';
    const stream = url.pathname === '/ws' || url.pathname === '/api/council/events';
    if (appAccess && (url.pathname.startsWith('/api/') || stream) && (!hook || isolatedDesktop)) {
      const access = stream ? url.searchParams.get('access') : req.headers.get('x-cozy-session');
      if (access !== appAccess) return new Response(null, { status: 403 });
    }
    if (appAccess && hook && req.headers.has('origin')) return new Response(null, {status:403});

    if (url.pathname.startsWith('/api/council/')) {
      const address = srv.requestIP(req)?.address;
      if (!address || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) {
        return Response.json({ error: 'Local connections only' }, { status: 403 });
      }
      if (url.pathname === '/api/council/events' && req.method === 'GET') {
        srv.timeout(req, 0);
        return councilStream();
      }
      if (url.pathname === '/api/council/status' && req.method === 'GET') {
        return Response.json(council.status(), { headers: { 'Cache-Control': 'no-store' } });
      }
      if (url.pathname === '/api/council/pick-workspace' && req.method === 'POST') {
        if (demoOnly) return new Response(null, {status: 403});
        if(onWindows && process.env.COZY_GUI){
          try {
            const child=Bun.spawn([process.env.COZY_GUI,'--internal','folder'], {
              cwd:process.cwd(),env:{...workerEnvironment(process.env),COZY_WORKER:'1'},stdin:'ignore',stdout:'pipe',stderr:'ignore'});
            const [code,out]=await Promise.all([child.exited,new Response(child.stdout).text()]);
            if(code || !localDrive(out))return Response.json({ok:false,cancelled:true});
            const real=realpathSync(out);
            if(real.toLowerCase()!==out.toLowerCase() || real.length<=3 || real.toLowerCase()===homedir().toLowerCase())return new Response(null,{status:403});
            chosenDesktopFolders.add(real);
            broadcastCouncilStatus();
            return Response.json({ok:true,workspace:{id:real,name:basename(real),path:real}});
          } catch {return new Response(null,{status:400});}
        }
        if (linuxHost) {
          // The picker inherits display settings only. Never pass the session key to it.
          const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
            /^(DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|HOME|LANG|LC_ALL)$/.test(key)));
          try {
            const child = Bun.spawn(['/usr/bin/zenity', '--file-selection', '--directory'], {
              env, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore',
            });
            const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
            if (code !== 0) return Response.json({ok:false, cancelled:true});
            const path = output.replace(/\n$/, '');
            if (!path.startsWith('/') || /[\r\n]/.test(path)) return new Response(null, {status:400});
            const real = realpathSync(path);
            if (real !== path || real === '/' || real === homedir()) return new Response(null, {status:403});
            chosenDesktopFolders.add(real);
            broadcastCouncilStatus();
            return Response.json({ok:true, workspace:{id:real, name:basename(real), path:real}});
          } catch { return new Response(null, {status:400}); }
        }
        if (process.platform !== 'darwin') {
          return Response.json({ ok: false, error: 'macOS에서만 폴더 선택 창을 지원합니다.' }, { status: 400 });
        }
        try {
          const proc = Bun.spawn([
            '/usr/bin/osascript', '-e',
            'POSIX path of (choose folder with prompt "회의에서 참고할 프로젝트 폴더를 선택하세요")',
          ], { stdout: 'pipe', stderr: 'pipe' });
          const stdout = (await new Response(proc.stdout).text()).trim().replace(/\/+$/, '');
          const code = await proc.exited;
          if (code !== 0 || !stdout) return Response.json({ ok: false, cancelled: true });
          const real = realpathSync(stdout);
          if (real === '/' || real === homedir()) {
            return Response.json({ ok: false, error: '루트나 홈 폴더 전체는 선택할 수 없어요.' }, { status: 400 });
          }
          saveCouncilWorkspace(real);
          broadcastCouncilStatus();
          return Response.json({ ok: true, workspace: { id: real, name: basename(real) || real, path: real } });
        } catch {
          return Response.json({ ok: false, error: '폴더를 선택할 수 없어요.' }, { status: 500 });
        }
      }
      if (url.pathname === '/api/council/cancel' && req.method === 'POST') {
        council.cancel();
        return Response.json({ ok: true });
      }
      if (url.pathname === '/api/council/preview' && req.method === 'POST') {
        const body = await readJsonBody<CouncilRequest>(req);
        if (!body.ok || demoOnly) return new Response(null, { status: 400 });
        try {
          const result = await consent.preview(body.data, discoverCouncilWorkspaces().map(item => item.path));
          return Response.json(result, {headers:{'Cache-Control':'no-store'}});
        } catch { return new Response(null, {status:400}); }
      }
      if (url.pathname === '/api/council/run' && req.method === 'POST') {
        const body = await readJsonBody<CouncilRequest>(req);
        if (!body.ok) return Response.json({ ok: false, error: body.error }, { status: body.status });
        try {
          if (council.busy) return Response.json({error:'Busy'}, {status:409});
          const approved = consent.consume((body.data as { ticket?: unknown })?.ticket);
          if (!approved && body.data?.demo !== true) return Response.json({ error: 'Confirm again' }, { status: 403 });
          const { runId } = approved ? council.start(approved.request, approved.pack) : council.start(body.data);
          return Response.json({ ok: true, runId });
        } catch (error) {
          return Response.json({ ok: false, error: (error as Error).message }, { status: error instanceof CouncilBusy ? 409 : 400 });
        }
      }
      return new Response('Not Found', { status: 404 });
    }

    if (url.pathname === '/ws') {
      if (srv.upgrade(req)) return undefined;
      return new Response('Upgrade failed', { status: 400 });
    }

    if (url.pathname === '/api/snapshot' && req.method === 'GET') {
      return Response.json(state.snapshot());
    }

    if ((url.pathname === '/api/workspaces' || url.pathname === '/api/workspace') && req.method === 'GET') {
      return workspaceResponse(url, state.snapshot(Date.now(), 'live').chefs);
    }

    if (url.pathname === '/api/themes' && req.method === 'GET') {
      return Response.json({ themes: discoverThemePacks() });
    }

    if (url.pathname === '/api/hook' && req.method === 'POST') {
      const parsed = await readJsonBody<HarnessHookEvent | { kind: 'probe'; nonce: string }>(req);
      if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: parsed.status });
      const body = parsed.data;
      if (body?.kind === 'probe') {
        if (typeof body.nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(body.nonce)) {
          return Response.json({ error: 'Invalid probe nonce' }, { status: 400 });
        }
        return Response.json({ probe: body.nonce });
      }
      if (!connected(body?.provider ?? 'custom')) return new Response(null, { status: 403 });
      if (typeof body?.sessionId !== 'string' || !body.sessionId.trim() || body.sessionId.length > 128) {
        return Response.json({ ok: false, error: 'Valid sessionId is required' }, { status: 400 });
      }
      if (!VALID_KINDS.has(body.kind)) {
        return Response.json({ ok: false, error: 'Invalid event kind' }, { status: 400 });
      }
      if (body.provider !== undefined && !VALID_PROVIDERS.has(body.provider)) {
        return Response.json({ ok: false, error: 'Invalid provider' }, { status: 400 });
      }
      if (body.station !== undefined && !STATION_BY_ID.has(body.station)) {
        return Response.json({ ok: false, error: 'Invalid station' }, { status: 400 });
      }
      if (body.parentId !== undefined && body.parentId !== null && (typeof body.parentId !== 'string' || body.parentId.length > 128)) {
        return Response.json({ ok: false, error: 'Invalid parentId' }, { status: 400 });
      }
      if (body.timestamp !== undefined) {
        const maxFuture = Date.now() + 5 * 60_000;
        if (typeof body.timestamp !== 'number' || !Number.isFinite(body.timestamp) || body.timestamp < 0 || body.timestamp > maxFuture) {
          return Response.json({ ok: false, error: 'Invalid timestamp' }, { status: 400 });
        }
      }
      if (body.taskId !== undefined && (body.kind !== 'turn_end' || typeof body.taskId !== 'string' ||
          !body.taskId.trim() || body.taskId.length > 128)) {
        return Response.json({ error: 'Expected a taskId on turn_end' }, { status: 400 });
      }
      if (body.checks !== undefined && (!body.taskId || !Array.isArray(body.checks) || body.checks.length > 32 ||
          !body.checks.every(c => c && typeof c.name === 'string' && c.name.trim() && c.name.length <= 160 &&
            ['passed', 'failed', 'stale'].includes(c.status)))) {
        return Response.json({ error: 'Expected a taskId and valid verification checks' }, { status: 400 });
      }
      if (body.checks) body.checks = body.checks.map(({ name, status }) => ({ name, status }));
      const field = body.kind === 'turn_start' ? 'request' : body.kind === 'turn_end' ? 'report' : 'activity';
      if (body.summary && !body.detail) body.detail = { [field]: body.summary };
      state.applyEvent(body, false);
      persistAndBroadcast();
      return Response.json({ ok: true });
    }

    if (url.pathname === '/api/mode' && req.method === 'POST') {
      const parsed = await readJsonBody<{ mode?: string }>(req);
      if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: parsed.status });
      // 'hybrid' was removed in 0.5.0-beta.1; older clients asking for it get live.
      const mode: HarnessMode | undefined =
        parsed.data.mode === 'hybrid' ? 'live' : (parsed.data.mode as HarnessMode | undefined);
      if (mode !== 'live' && mode !== 'demo') {
        return Response.json({ ok: false, error: 'Invalid mode' }, { status: 400 });
      }
      if (demoOnly && mode === 'live') return new Response(null, { status: 403 });
      state.setMode(mode);
      broadcast();
      return Response.json({ ok: true, mode });
    }

    if (url.pathname === '/api/demo/trigger' && req.method === 'POST') {
      const parsed = await readJsonBody<{ kind?: 'requires_action' | 'delegate' | 'done' | 'error' }>(req);
      if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: parsed.status });
      const kind = parsed.data.kind ?? 'requires_action';
      if (!VALID_DEMO_KINDS.has(kind)) {
        return Response.json({ ok: false, error: 'Invalid demo kind' }, { status: 400 });
      }
      simulator.triggerScenario(kind);
      return Response.json({ ok: true });
    }

    if (url.pathname === '/api/orders' && req.method === 'POST') {
      const parsed = await readJsonBody<{
        title?: string;
        provider?: 'claude' | 'codex' | 'antigravity' | 'gemini' | 'custom';
        station?: CuisineStationId;
        cwd?: string;
        prompt?: string;
      }>(req);
      if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: parsed.status });
      const title = typeof parsed.data.title === 'string' ? parsed.data.title.trim() : '';
      if (!title) {
        return Response.json({ ok: false, error: 'title is required' }, { status: 400 });
      }
      const validProviders = new Set(['claude', 'codex', 'antigravity', 'gemini', 'custom']);
      const provider = parsed.data.provider && validProviders.has(parsed.data.provider) ? parsed.data.provider : 'claude';
      if (!demoOnly && !connected(provider)) return new Response(null, { status: 403 });
      const providerStationMap: Record<string, CuisineStationId> = {
        claude: 'korean',
        codex: 'western',
        antigravity: 'mexican',
        gemini: 'southeast',
        custom: 'chinese',
      };
      const station = parsed.data.station && STATION_BY_ID.has(parsed.data.station)
        ? parsed.data.station
        : (providerStationMap[provider] ?? 'korean');
      const order = state.addOrder(title, station, false, Date.now(), {
        provider,
        cwd: parsed.data.cwd ?? null,
        prompt: parsed.data.prompt ?? null,
      });
      if (!demoOnly && !savePersistedState(state.exportPersisted())) {
        state.removeOrder(order.id);
        return Response.json({ error: 'Could not save order' }, { status: 503 });
      }
      broadcast();
      return Response.json({ ok: true, order });
    }

    if (url.pathname.startsWith('/api/orders/') && req.method === 'DELETE') {
      const orderId = decodeURIComponent(url.pathname.slice('/api/orders/'.length));
      const removed = state.removeOrder(orderId);
      if (removed) persistAndBroadcast();
      return Response.json({ ok: removed });
    }

    if (url.pathname === '/api/dishes/ack-all' && req.method === 'POST') {
      const removed = state.acknowledgeAllDishes();
      if (removed > 0) persistAndBroadcast();
      return Response.json({ ok: true, removed });
    }

    if (url.pathname.startsWith('/api/dishes/') && url.pathname.endsWith('/followup') && req.method === 'POST') {
      const dishId = decodeURIComponent(url.pathname.slice('/api/dishes/'.length, -'/followup'.length));
      const order = state.followupDish(dishId);
      if (order) persistAndBroadcast();
      return Response.json({ ok: !!order, order });
    }

    if (
      url.pathname.startsWith('/api/dishes/') &&
      (url.pathname.endsWith('/ack') || url.pathname.endsWith('/dismiss')) &&
      req.method === 'POST'
    ) {
      const isDismiss = url.pathname.endsWith('/dismiss');
      const suffix = isDismiss ? '/dismiss' : '/ack';
      const dishId = decodeURIComponent(url.pathname.slice('/api/dishes/'.length, -suffix.length));
      const removed = isDismiss ? state.dismissDish(dishId) : state.acknowledgeDish(dishId);
      if (removed) persistAndBroadcast();
      return Response.json({ ok: removed });
    }

    if (url.pathname === '/api/chef-positions' && req.method === 'POST') {
      const parsed = await readJsonBody<{ themeId?: string; slotKey?: string; x?: number; y?: number; rev?: string }>(req);
      if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: parsed.status });
      const { themeId, slotKey, x, y, rev } = parsed.data;
      if (typeof themeId !== 'string' || typeof slotKey !== 'string' || typeof x !== 'number' || typeof y !== 'number') {
        return Response.json({ ok: false, error: 'themeId, slotKey, x, and y are required' }, { status: 400 });
      }
      if (rev !== undefined && typeof rev !== 'string') {
        return Response.json({ ok: false, error: 'rev must be a string' }, { status: 400 });
      }
      const previous = state.exportPersisted().chefPositions[themeId]?.[slotKey];
      const ok = state.setChefPosition(themeId, slotKey, x, y, rev);
      if (!ok) return Response.json({ ok: false, error: 'Invalid themeId, slotKey, or coordinates' }, { status: 400 });
      if (!demoOnly && !savePersistedState(state.exportPersisted())) {
        if (previous) state.setChefPosition(themeId, slotKey, previous.x, previous.y, previous.rev);
        else state.resetChefPositions(themeId, slotKey);
        return Response.json({ error: 'Could not save position' }, { status: 503 });
      }
      broadcast();
      return Response.json({ ok: true });
    }

    if (url.pathname === '/api/chef-positions' && req.method === 'DELETE') {
      const themeId = url.searchParams.get('themeId') ?? undefined;
      const slotKey = url.searchParams.get('slotKey') ?? undefined;
      const changed = state.resetChefPositions(themeId, slotKey);
      if (changed) persistAndBroadcast();
      return Response.json({ ok: true, changed });
    }

    // Serve local theme pack image/json assets safely (strict allowlist: no JS/HTML/SVG!)
    if (url.pathname.startsWith('/themes/') && req.method === 'GET') {
      const relTheme = url.pathname.slice('/themes/'.length);
      const target = resolve(THEMES_DIR, relTheme);
      const ext = extname(target).toLowerCase();
      if (target.startsWith(THEMES_DIR + sep) && ALLOWED_THEME_EXTS.has(ext) && existsSync(target)) {
        return new Response(Bun.file(target));
      }
      return new Response('Not Found', { status: 404 });
    }

    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const filePath = resolve(PUBLIC_DIR, rel);
    if (filePath.startsWith(PUBLIC_DIR + sep) && existsSync(filePath)) {
      return new Response(Bun.file(filePath));
    }
    return new Response('Not Found', { status: 404 });
  },
  websocket: {
    open(ws) {
      clients.add(ws);
      ws.send(JSON.stringify({ type: 'snapshot', data: state.snapshot() }));
    },
    close(ws) {
      clients.delete(ws);
    },
    message() {},
  },
});

function startServer() {
  try {
    return listen();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    if (process.env.COZY_APP_PROVIDERS !== undefined) {
      PORT = 0;
      return listen();
    }
    console.error(`Port ${PORT} is already in use. Open the running dashboard or choose another PORT.`);
    process.exit(1);
  }
}

const server = startServer();
const stopWsl=watchWsl(state,persistAndBroadcast);
if (!demoOnly) watcher.start();
simulator.start();

const shutdown = (): void => {
  council.cancel();
  stopWsl();
  watcher.stop();
  simulator.stop();
  server.stop(true);
  setTimeout(() => process.exit(0), 400);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (process.env.COZY_APP_PROVIDERS !== undefined) console.log('COZY_READY ' + server.port);
console.log(`🏡 Cozy Harness running at http://${HOST}:${server.port}`);

// When launched by the macOS menu bar app, exit if that app goes away so no orphan server keeps the port.
const parentPid = Number(process.env.COZY_HARNESS_PARENT_PID ?? 0);
if (parentPid > 0) {
  setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch {
      shutdown();
    }
  }, 2000).unref?.();
}
