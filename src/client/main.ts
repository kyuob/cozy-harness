import { serverFetch, streamQuery } from './connection.ts';
import {
  STATION_BY_ID,
  STATIONS,
  type AgentChefSlot,
  type AgentProvider,
  type CuisineStationId,
  type CouncilAgent,
  type CouncilRun,
  type HarnessMode,
  type KitchenSnapshot,
  type ThemePackManifest,
} from '../shared/types.ts';
import { createDioramaScene, type LabelProjection } from './diorama-scene.ts';
import { currentCustomPosition } from '../shared/positions.ts';
import { alertActions, nextAlertMode, parseAlertMode, type AlertMode } from '../shared/alerts.ts';
import { createBanterEngine, type BanterBubble } from '../shared/banter.ts';
import { createBanterMemoryStore } from '../shared/banter-memory.ts';
import { createCouncilPanel, names as councilNames } from './council-panel.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let lang: 'ko' | 'en' = 'ko';
let themes: ThemePackManifest[] = [];
let activeTheme: ThemePackManifest | null = null;
let snapshot: KitchenSnapshot | null = null;
let selectedChefId: string | null = null;
let selectedDishId: string | null = null;
let drawerOpen = false;
const urlParams = new URLSearchParams(location.search);
// ?compact=1 is the macOS menu bar popover: the native app plays the alert sound, so the page stays quiet.
const isDesktop = urlParams.get('desktop') === '1';
// The GTK host shares the Windows desktop layout and Ctrl shortcuts.
const isWindowsApp = isDesktop && (urlParams.get('windows') === '1' || urlParams.get('linux') === '1');
if (isWindowsApp) document.body.classList.add('windows-app');
if (isDesktop) $('btn-alerts').style.display = 'none';
const isCompact = urlParams.get('compact') === '1';
let themeMenuOpen = false;
let helpOpen = false;
let showLabels = false;
let prevWaitingCount = 0;
let lastDesktopState = '';
// The native tray receives counters and display preferences, never prompts or file paths.
function syncDesktop(waiting: number) {
  if (isCompact || urlParams.get('windows') !== '1' || !activeTheme) return;
  const state = JSON.stringify({ waiting, theme: activeTheme.id, labels: showLabels, banter: showBanter });
  if (lastDesktopState === state) return;
  (window as Window & {chrome?: {webview?: {postMessage(s:string):void}}}).chrome?.webview?.postMessage(state);
  lastDesktopState = state;
}
let alertMode: AlertMode = 'sound';
try { alertMode = parseAlertMode(localStorage.getItem('cozy_harness_alerts')); } catch {}
const BANTER_KEY = 'cozy_harness_banter';
let showBanter = true;
const banterParam = urlParams.get('banter');
if (banterParam === '1' || banterParam === '0') {
  showBanter = banterParam === '1';
} else {
  try {
    const saved = localStorage.getItem(BANTER_KEY);
    if (saved === 'on' || saved === 'off') showBanter = saved === 'on';
  } catch {}
}
const banterMemory = createBanterMemoryStore({ storage: {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
} });
let banter = createBanterEngine({ memory: banterMemory });
type StageBubble = Pick<BanterBubble, 'chefId' | 'text'> & { agent?: CouncilAgent };
let bubbles: readonly StageBubble[] = [];
const bubbleEls = new Map<string, { bubble: StageBubble; el: HTMLDivElement }>();
const bubbleLayer = $('chef-bubbles');

const labelEls = new Map<string, { el: HTMLButtonElement; ico: HTMLSpanElement; name: HTMLSpanElement; key: string }>();
const dishLabelEls = new Map<string, { el: HTMLButtonElement; ico: HTMLSpanElement; name: HTMLSpanElement; key: string }>();

const PROVIDER_LABEL: Record<AgentProvider, string> = {
  claude: 'Claude Code',
  codex: 'Codex CLI',
  antigravity: 'Antigravity',
  gemini: 'Gemini CLI',
  custom: 'Custom Agent',
};

const PROVIDER_SHORT: Record<AgentProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'AGY',
  gemini: 'Gemini',
  custom: 'Agent',
};

function getProviderLabel(provider?: AgentProvider, short = false): string {
  const key: AgentProvider = provider && provider in PROVIDER_LABEL ? provider : 'custom';
  return short ? PROVIDER_SHORT[key] : PROVIDER_LABEL[key];
}

const STATE_BADGE: Record<AgentChefSlot['state'], { icon: string; ko: string; en: string; cls: string }> = {
  working: { icon: '⚡', ko: '작업중', en: 'Working', cls: 'st-working' },
  thinking: { icon: '💭', ko: '분석중', en: 'Thinking', cls: 'st-thinking' },
  requires_action: { icon: '❓', ko: '승인 대기', en: 'Needs Approval', cls: 'st-alert' },
  delegating: { icon: '🔔', ko: '작업 위임', en: 'Delegating', cls: 'st-delegate' },
  done: { icon: '✅', ko: '완료', en: 'Done', cls: 'st-done' },
  error: { icon: '⚠️', ko: '오류', en: 'Error', cls: 'st-error' },
  idle: { icon: '💤', ko: '대기', en: 'Idle', cls: 'st-idle' },
};

async function safeFetch(url: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await serverFetch(url, init);
  } catch {
    return null;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

let sharedAudioCtx: AudioContext | null = null;

function playAlertChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {}
}

function notificationPermission(): 'granted' | 'denied' | 'default' | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

function showApprovalNotification(waiting: number): void {
  try {
    const n = new Notification('COZY HARNESS', {
      body: lang === 'ko' ? `❓ 승인 대기 ${waiting}건` : `❓ ${waiting} waiting for approval`,
      tag: 'cozy-harness-approval',
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {}
}

function renderAlertButton(): void {
  const btn = $('btn-alerts');
  const label: Record<AlertMode, [string, string]> = {
    sound: ['🔔 소리', '🔔 Sound'],
    'sound+notify': ['🔔 소리+알림', '🔔 Sound+Notify'],
    off: ['🔕 끔', '🔕 Muted'],
  };
  btn.textContent = label[alertMode][lang === 'ko' ? 0 : 1];
  btn.classList.toggle('active', alertMode !== 'off');
  btn.title = lang === 'ko'
    ? '승인 대기 알림: 소리 → 소리+데스크톱 알림(탭이 뒤에 있을 때) → 끔'
    : 'Approval alerts: sound → sound + desktop notification (when the tab is in the background) → off';
}

async function cycleAlertMode(): Promise<void> {
  let next = nextAlertMode(alertMode);
  if (next === 'sound+notify') {
    if (notificationPermission() === 'default') {
      try { await Notification.requestPermission(); } catch {}
    }
    // Without permission desktop notifications cannot work, so skip straight to the next mode.
    if (notificationPermission() !== 'granted') next = nextAlertMode(next);
  }
  alertMode = next;
  try { localStorage.setItem('cozy_harness_alerts', alertMode); } catch {}
  renderAlertButton();
}

const scene = createDioramaScene($<HTMLCanvasElement>('kitchen-canvas'), {
  onSelectChef(chefId) {
    selectedDishId = null;
    selectedChefId = chefId;
    scene.focusChef(chefId);
    renderInspector();
  },
  onSelectDish(dishId) {
    selectedChefId = null;
    selectedDishId = dishId;
    scene.focusDish(dishId);
    renderInspector();
  },
  onEmptyClick(doubleTap) {
    if (doubleTap) {
      scene.focusStation('overview');
      highlightStation('overview');
    }
    selectedChefId = null;
    selectedDishId = null;
    renderInspector();
    if (drawerOpen) setDrawer(false);
    if (themeMenuOpen) setThemeMenuOpen(false);
  },
  async onMoveChef(themeId, slotKey, x, y, rev) {
    const response = await safeFetch('/api/chef-positions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ themeId, slotKey, x, y, rev }),
    });
    const status = $('position-status');
    status.classList.toggle('hidden', Boolean(response?.ok));
    status.textContent = response?.ok ? '' : (lang === 'ko'
      ? '위치를 저장하지 못했습니다. 연결을 확인하고 캐릭터를 다시 옮겨 주세요.'
      : 'Position not saved. Check the connection and drag the character again.');
  },
  onLabels(labels, dishLabels) {
    updateFloatingLabels(labels, dishLabels);
  },
});

function getStationLabel(stationId: CuisineStationId, short = false): string {
  const z = activeTheme?.zones[stationId];
  if (z) {
    if (short) return lang === 'ko' ? z.label.shortKo : z.label.shortEn;
    return z.label[lang];
  }
  const fallback = STATION_BY_ID.get(stationId);
  return fallback ? fallback.name[lang] : stationId;
}

function highlightStation(station: CuisineStationId | 'overview'): void {
  document.querySelectorAll<HTMLButtonElement>('[data-station]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.station === station);
  });
}

function setBoardTab(tab: 'orders' | 'cooking' | 'served'): void {
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    const isActive = btn.dataset.tab === tab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  $('pane-orders').classList.toggle('hidden', tab !== 'orders');
  $('pane-cooking').classList.toggle('hidden', tab !== 'cooking');
  $('pane-served').classList.toggle('hidden', tab !== 'served');
}

function setThemeMenuOpen(open: boolean): void {
  themeMenuOpen = open;
  if (open) renderThemeBar();
  $('theme-bar').classList.toggle('hidden', !open);
  $('btn-theme-toggle').setAttribute('aria-expanded', String(open));
}

function renderThemeBar(): void {
  const bar = $('theme-bar');
  const current = activeTheme ?? themes[0];
  if (current) {
    $('theme-current-label').textContent = `${current.icon} ${current.name[lang]}`;
  }
  bar.replaceChildren(...themes.map((t) => {
    const isActive = t.id === activeTheme?.id;
    const btn = el('button', isActive ? 'active' : undefined);
    btn.type = 'button';
    btn.role = 'menuitemradio';
    btn.setAttribute('aria-checked', String(isActive));
    btn.dataset.theme = t.id;
    btn.append(
      el('span', undefined, `${t.icon} ${t.name[lang]}`),
      el('span', undefined, isActive ? '✓' : ''),
    );
    btn.onclick = () => {
      selectTheme(t.id);
      setThemeMenuOpen(false);
    };
    return btn;
  }));
  if (activeTheme) {
    const themeId = activeTheme.id;
    const saved = Object.keys(snapshot?.chefPositions?.[themeId] ?? {}).length;
    const reset = el(
      'button',
      'theme-menu-reset',
      lang === 'ko' ? `↺ 이 테마 캐릭터 위치 초기화${saved ? ` (${saved})` : ''}` : `↺ Reset character positions${saved ? ` (${saved})` : ''}`,
    );
    reset.type = 'button';
    reset.role = 'menuitem';
    reset.disabled = saved === 0;
    reset.onclick = async () => {
      await safeFetch(`/api/chef-positions?themeId=${encodeURIComponent(themeId)}`, { method: 'DELETE' });
      setThemeMenuOpen(false);
    };
    bar.append(reset);
  }
}

function getServedHintText(): string {
  return lang === 'ko'
    ? '미확인 완료 결과물 (클릭해 에이전트·Git 근거 확인)'
    : 'Unacknowledged deliverables (click to inspect agent & Git evidence)';
}

function selectTheme(id: string): void {
  const next = themes.find((t) => t.id === id) ?? themes[0];
  if (!next) return;
  activeTheme = next;
  queueMicrotask(()=>syncDesktop(prevWaitingCount));
  try { localStorage.setItem('cozy_harness_theme', next.id); } catch {}
  scene.loadTheme(next);
  $('brand-icon').textContent = next.icon;
  $('brand-title').textContent = 'COZY HARNESS';
  $('served-hint').textContent = getServedHintText();
  if (helpOpen) renderShortcutsModal();
  renderThemeBar();
  renderStationBar();
  renderBoard();
  renderInspector();
}

function updateFloatingLabels(projections: LabelProjection[], dishProjections: LabelProjection[]): void {
  if (!snapshot) return;
  const layer = $('chef-labels');

  const chefMap = new Map(snapshot.chefs.map((c) => [c.id, c]));
  const seenChefs = new Set<string>();
  for (const p of projections) {
    const chef = chefMap.get(p.id);
    if (!chef) continue;
    seenChefs.add(p.id);
    let entry = labelEls.get(p.id);
    if (!entry) {
      const btn = el('button', 'chef-pill');
      btn.type = 'button';
      const ico = el('span', 'pill-ico');
      const name = el('span', 'pill-name');
      btn.append(ico, name);
      btn.onclick = () => {
        selectedDishId = null;
        selectedChefId = chef.id;
        scene.focusChef(chef.id);
        renderInspector();
      };
      layer.appendChild(btn);
      entry = { el: btn, ico, name, key: '' };
      labelEls.set(p.id, entry);
    }
    const badge = STATE_BADGE[chef.state];
    const isSel = selectedChefId === chef.id;
    const prefix = chef.synthetic ? '' : '● ';
    const prov = getProviderLabel(chef.provider, true);
    const displayName = chef.name.toLowerCase().includes(prov.toLowerCase()) || chef.name.toLowerCase().includes(chef.provider)
      ? chef.name
      : `${prov} · ${chef.name}`;
    const shortTask = chef.currentTool && !(isWindowsApp && chef.synthetic) ? ` [${chef.currentTool}]` : '';
    const labelText = `${prefix}${displayName}${shortTask}`;
    const key = `${chef.state}|${labelText}|${isSel ? 1 : 0}`;
    if (entry.key !== key) {
      entry.key = key;
      entry.el.className = `chef-pill ${badge.cls}${isSel ? ' is-selected' : ''}`;
      entry.ico.textContent = badge.icon;
      entry.name.textContent = labelText;
    }
    const shouldShow = p.visible && (showLabels || isSel || chef.state === 'requires_action');
    entry.el.style.display = shouldShow ? 'flex' : 'none';
    if (shouldShow) {
      const inset = isWindowsApp ? entry.el.offsetWidth / 2 + 10 : 0;
      const x = isWindowsApp ? Math.max(inset, Math.min(p.x, layer.clientWidth - inset)) : p.x;
      entry.el.style.transform = `translate(${x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }
  for (const [id, entry] of labelEls) {
    if (!seenChefs.has(id)) {
      entry.el.remove();
      labelEls.delete(id);
    }
  }

  const dishMap = new Map(snapshot.servedDishes.map((d) => [d.id, d]));
  const seenDishes = new Set<string>();
  for (const p of dishProjections) {
    const dish = dishMap.get(p.id);
    if (!dish) continue;
    seenDishes.add(p.id);
    let entry = dishLabelEls.get(p.id);
    if (!entry) {
      const btn = el('button', 'chef-pill dish-pill');
      btn.type = 'button';
      const ico = el('span', 'pill-ico', '📦');
      const name = el('span', 'pill-name');
      btn.append(ico, name);
      btn.onclick = () => {
        selectedChefId = null;
        selectedDishId = dish.id;
        scene.focusDish(dish.id);
        renderInspector();
      };
      layer.appendChild(btn);
      entry = { el: btn, ico, name, key: '' };
      dishLabelEls.set(p.id, entry);
    }
    const isSel = selectedDishId === dish.id;
    const prov = getProviderLabel(dish.provider, true);
    const shortTitle = dish.dishTitle.length > 16 ? `${dish.dishTitle.slice(0, 16)}…` : dish.dishTitle;
    const pillText = `${prov}: ${shortTitle}`;
    const key = `${pillText}|${isSel ? 1 : 0}`;
    if (entry.key !== key) {
      entry.key = key;
      entry.el.className = `chef-pill dish-pill${isSel ? ' is-selected' : ''}`;
      entry.name.textContent = pillText;
    }
    const shouldShowDish = p.visible && (showLabels || isSel);
    entry.el.style.display = shouldShowDish ? 'flex' : 'none';
    if (shouldShowDish) {
      entry.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }
  for (const [id, entry] of dishLabelEls) {
    if (!seenDishes.has(id)) {
      entry.el.remove();
      dishLabelEls.delete(id);
    }
  }

  updateBubbles(projections);
}

function updateBubbles(projections: LabelProjection[]): void {
  for (const [id, entry] of bubbleEls) {
    if (!bubbles.includes(entry.bubble) || !projections.some((p) => p.id === id && p.visible)) {
      entry.el.remove();
      bubbleEls.delete(id);
    }
  }
  if (bubbles.length === 0) return;

  const stageWidth = bubbleLayer.clientWidth;
  const placed: { x: number; y: number; half: number; top: number }[] = [];
  for (const bubble of bubbles) {
    const p = projections.find((projection) => projection.id === bubble.chefId && projection.visible);
    if (!p) continue;
    let entry = bubbleEls.get(bubble.chefId);
    if (!entry) {
      const node = el('div', 'chef-bubble', bubble.text);
      if (bubble.agent) {
        node.classList.add('council');
        node.prepend(el('b', '', councilNames[bubble.agent]));
      }
      bubbleLayer.appendChild(node);
      entry = { bubble, el: node };
      bubbleEls.set(bubble.chefId, entry);
    }
    const halfWidth = entry.el.offsetWidth / 2;
    let x = Math.max(8 + halfWidth, Math.min(p.x, stageWidth - 8 - halfWidth));
    const pillVisible = labelEls.get(p.id)?.el.style.display === 'flex';
    let y = p.y - 8 - (pillVisible ? 32 : 0);
    if (bubble.agent) {
      const height = entry.el.offsetHeight;
      for (const other of placed.sort((a, b) => b.y - a.y)) {
        if (Math.abs(x - other.x) < halfWidth + other.half + 6 && y > other.top && y - height < other.y) {
          y = other.top - 9;
        }
      }
      y = Math.max(height + 6, y);
      placed.push({ x, y, half: halfWidth, top: y - height });
    }
    if (isWindowsApp && isCompact) {
      // Use the space next to the board button before moving a bubble over its label.
      const height = entry.el.offsetHeight;
      const besideButton = stageWidth >= entry.el.offsetWidth + 66;
      const floor = height + (besideButton ? 6 : 44);
      const below = pillVisible && floor > y;
      y = below ? p.y + 10 + height : Math.max(y, floor);
      if (besideButton && y - height < 44) x = Math.max(x, 58 + halfWidth);
      entry.el.classList.toggle('below-label', below);
    } else if (isWindowsApp) y = Math.max(y, entry.el.offsetHeight + 76);
    entry.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
  }
}

function renderStationBar(): void {
  const bar = $('station-bar');
  const items: Array<{ id: CuisineStationId | 'overview'; label: string }> = [
    { id: 'overview', label: lang === 'ko' ? '🏨 전체 홀' : '🏨 Overview' },
    ...STATIONS.map((s) => ({
      id: s.id,
      label: getStationLabel(s.id, true),
    })),
  ];
  bar.replaceChildren(...items.map((item) => {
    const btn = el('button', 'glass-btn', item.label);
    btn.type = 'button';
    btn.dataset.station = item.id;
    btn.onclick = () => {
      scene.focusStation(item.id);
      highlightStation(item.id);
    };
    return btn;
  }));
  highlightStation('overview');
}

const sampleTools: Record<string, [string, string]> = {
    edit_file: ['파일 편집 중', 'Editing a file'],
    write_file: ['파일 작성 중', 'Writing a file'],
    read_file: ['파일을 읽는 중', 'Reading a file'],
    run_command: ['명령 실행 중', 'Running a command'],
    grep_search: ['프로젝트 검색 중', 'Searching the project'],
    verify_build: ['빌드 확인 중', 'Checking the build'],
    test_suite: ['테스트 실행 중', 'Running tests'],
    invoke_subagent: ['작업 위임 중', 'Delegating work'],
};
const demoStates: Record<AgentChefSlot['state'], string> = {
  idle: 'Ready', thinking: 'Planning', working: 'Working', requires_action: 'Waiting for approval',
  delegating: 'Delegating work', done: 'Completed', error: 'Needs attention',
};
function sampleActivity(chef: AgentChefSlot): string {
  const label = sampleTools[chef.currentTool ?? ''] ?? ['작업 중', demoStates[chef.state]];
  return label[lang === 'ko' ? 0 : 1];
}

function buildChefRow(chef: AgentChefSlot): HTMLButtonElement {
  const st = STATE_BADGE[chef.state];
  const btn = el('button', `roster-row ${st.cls}${selectedChefId === chef.id ? ' active' : ''}`);
  btn.type = 'button';
  const top = el('div', 'roster-top');
  const liveTag = chef.synthetic ? getProviderLabel(chef.provider) : `● ${getProviderLabel(chef.provider)}`;
  top.append(
    el('strong', undefined, `${st.icon} ${chef.name}`),
    el('span', 'roster-tag', liveTag),
  );
  const sample = isWindowsApp && chef.synthetic;
  const subParts = [sample ? sampleActivity(chef) : chef.detail?.request || chef.detail?.activity || chef.summary];
  if (chef.currentTool && !sample) subParts.push(`Tool: ${chef.currentTool}`);
  if (chef.cwd) subParts.push(chef.cwd.split('/').slice(-2).join('/'));
  btn.append(top, el('div', 'roster-sub', subParts.join(' · ')));
  btn.onclick = () => {
    selectedDishId = null;
    selectedChefId = chef.id;
    scene.focusChef(chef.id);
    renderInspector();
  };
  return btn;
}

async function postDishAction(dishId: string, action: 'ack' | 'followup' | 'dismiss'): Promise<void> {
  if (selectedDishId === dishId) selectedDishId = null;
  await safeFetch(`/api/dishes/${encodeURIComponent(dishId)}/${action}`, { method: 'POST' });
}

async function deleteOrder(orderId: string): Promise<void> {
  await safeFetch(`/api/orders/${encodeURIComponent(orderId)}`, { method: 'DELETE' });
}

function renderBoard(): void {
  if (!snapshot) return;

  const waitingChefs = snapshot.chefs.filter((c) => c.state === 'requires_action' || c.state === 'idle');
  const cookingChefs = snapshot.chefs.filter(
    (c) => c.state === 'working' || c.state === 'thinking' || c.state === 'delegating' || c.state === 'error',
  );
  const servedDishes = snapshot.servedDishes;

  $('tab-orders').textContent = lang === 'ko'
    ? `📋 대기 (${snapshot.orders.length + waitingChefs.length})`
    : `📋 Queue (${snapshot.orders.length + waitingChefs.length})`;
  $('tab-cooking').textContent = lang === 'ko'
    ? `⚡ 진행중 (${cookingChefs.length})`
    : `⚡ Active (${cookingChefs.length})`;
  $('tab-served').textContent = lang === 'ko'
    ? `✅ 완료 (${servedDishes.length})`
    : `✅ Results (${servedDishes.length})`;

  const orderNodes: HTMLElement[] = waitingChefs.map(buildChefRow);
  for (const ord of snapshot.orders) {
    const row = el('div', 'roster-row order-ticket-row');
    const top = el('div', 'roster-top');
    const actions = el('div');
    actions.style.display = 'flex';
    actions.style.gap = '4px';
    const copyBtn = el('button', 'mini-ack', '📋');
    copyBtn.type = 'button';
    copyBtn.title = lang === 'ko' ? '프롬프트 복사' : 'Copy prompt';
    copyBtn.onclick = () => {
      try { navigator.clipboard?.writeText(ord.prompt || ord.title); } catch {}
    };
    const delBtn = el('button', 'mini-ack', '✕');
    delBtn.type = 'button';
    delBtn.title = lang === 'ko' ? '삭제' : 'Remove';
    delBtn.onclick = () => void deleteOrder(ord.id);
    actions.append(copyBtn, delBtn);
    top.append(el('strong', undefined, `📋 ${ord.title}`), actions);
    const agentLabel = getProviderLabel(ord.provider);
    const subText = ord.cwd ? `${agentLabel} · ${ord.cwd}` : agentLabel;
    row.append(top, el('div', 'roster-sub', subText));
    orderNodes.push(row);
  }
  if (!orderNodes.length) {
    orderNodes.push(el('div', 'empty-note', lang === 'ko' ? '대기 중인 작업이 없습니다.' : 'No queued tasks.'));
  }
  $('orders-list').replaceChildren(...orderNodes);

  const cookingNodes: HTMLElement[] = cookingChefs.map(buildChefRow);
  if (!cookingNodes.length) {
    cookingNodes.push(el('div', 'empty-note', lang === 'ko' ? '현재 실행 중인 에이전트가 없습니다.' : 'No active agents right now.'));
  }
  $('cooking-list').replaceChildren(...cookingNodes);

  const servedNodes: HTMLElement[] = servedDishes.map((dish) => {
    const timeStr = new Date(dish.completedAt).toLocaleTimeString(isWindowsApp ? lang : [], { hour: '2-digit', minute: '2-digit' });
    const row = el('div', `roster-row served-row${selectedDishId === dish.id ? ' active' : ''}`);
    const top = el('div', 'roster-top');
    const ackBtn = el('button', 'mini-ack confirm', lang === 'ko' ? '수락' : 'Accept');
    ackBtn.type = 'button';
    ackBtn.onclick = () => void postDishAction(dish.id, 'ack');
    top.append(el('strong', undefined, `📦 ${dish.dishTitle}`), ackBtn);
    const metaParts = [getProviderLabel(dish.provider), dish.chefName, timeStr];
    if (dish.branch) metaParts.push(`🌿 ${dish.branch}`);
    row.append(top, el('div', 'roster-sub', metaParts.join(' · ')));
    row.onclick = (e) => {
      if ((e.target as HTMLElement).closest('.mini-ack')) return;
      selectedChefId = null;
      selectedDishId = dish.id;
      scene.focusDish(dish.id);
      renderInspector();
    };
    return row;
  });
  if (!servedNodes.length) {
    servedNodes.push(el(
      'div',
      'empty-note',
      lang === 'ko' ? '모든 완료 결과물을 확인했습니다! ✨' : 'All completed deliverables have been reviewed! ✨',
    ));
  }
  $('served-list').replaceChildren(...servedNodes);

  const ticker = $('event-feed');
  ticker.replaceChildren(...snapshot.events.slice(0, 8).map((ev) => {
    const div = el('div', 'feed-item');
    const sec = new Date(ev.timestamp).toLocaleTimeString(isWindowsApp ? lang : [], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    div.append(
      el('span', 'feed-time', sec),
      document.createTextNode(' '),
      el('strong', undefined, ev.chefName),
      document.createTextNode(` · ${isWindowsApp && ev.synthetic && lang === 'en' && /[가-힣]/u.test(ev.message) ? demoStates[ev.state] : ev.message}`),
    );
    return div;
  }));
}

function sessionDetailRows(detail: AgentChefSlot['detail']): HTMLElement[] {
  const labels = lang === 'ko' ? ['요청받은 일', '최근 활동', '마지막으로 보고한 결과']
    : ['Request', 'Recent activity', 'Last reported result'];
  const values = [detail?.request, detail?.activity, detail?.report];
  return labels.map((label, i) => {
    const row = el('div');
    row.append(el('strong', undefined, label), document.createTextNode(' · ' +
      (values[i] || (lang === 'ko' ? '기록 없음' : 'Not recorded'))));
    return row;
  });
}

function renderInspector(): void {
  const card = $('chef-inspector');
  const actionsEl = $('insp-actions');
  const evidenceEl = $('insp-evidence');

  if (selectedDishId) {
    const dish = snapshot?.servedDishes.find((d) => d.id === selectedDishId);
    if (!dish) {
      selectedDishId = null;
      card.classList.add('hidden');
      return;
    }
    const secs = Math.floor(dish.runningMs / 1000);
    const doneAt = new Date(dish.completedAt).toLocaleTimeString(isWindowsApp ? lang : [], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    $('insp-title').textContent = `📦 ${dish.dishTitle}`;
    $('insp-meta').textContent = `${getProviderLabel(dish.provider)} · ${dish.chefName} · ${doneAt}`;
    $('insp-summary').textContent = dish.summary;
    $('insp-tool').textContent = lang === 'ko'
      ? `실행 시간 ${secs}s${dish.cwd ? ` · ${dish.cwd}` : ''}`
      : `Turn ${secs}s${dish.cwd ? ` · ${dish.cwd}` : ''}`;

    // Build evidence box (branch, toolsUsed, changedFiles, VS Code link)
    const evNodes = sessionDetailRows(dish.detail);
    if (dish.taskId) evNodes.push(el('div', undefined, `${lang === 'ko' ? '작업' : 'Task'} · ${dish.taskId}`));
    if (dish.checks?.length) {
      const labels = lang === 'ko'
        ? { passed: '통과', failed: '실패', stale: '재검증 필요' }
        : { passed: 'Passed', failed: 'Failed', stale: 'Recheck needed' };
      for (const check of dish.checks) evNodes.push(el('div', undefined, `${check.name} · ${labels[check.status]}`));
    } else {
      evNodes.push(el('div', undefined, lang === 'ko' ? '검증 결과 미수신' : 'No verification results received'));
    }
    if (dish.branch) evNodes.push(el('div', undefined, `🌿 Branch: ${dish.branch}`));
    if (dish.toolsUsed?.length) evNodes.push(el('div', undefined, `🛠️ Tools: ${dish.toolsUsed.join(', ')}`));
    if (dish.changedFiles?.length) {
      evNodes.push(el('div', undefined, `📄 Changed (${dish.changedFiles.length}): ${dish.changedFiles.slice(0, 3).join(', ')}`));
    }
    if (dish.vscodeUri && dish.vscodeUri.startsWith('vscode://file')) {
      const link = el('a', undefined, lang === 'ko' ? '↗ VS Code에서 폴더 열기' : '↗ Open in VS Code');
      link.href = dish.vscodeUri;
      evNodes.push(link);
    }
    if (evNodes.length) {
      evidenceEl.replaceChildren(...evNodes);
      evidenceEl.classList.remove('hidden');
    } else {
      evidenceEl.classList.add('hidden');
    }

    $('btn-ack-dish').textContent = lang === 'ko' ? '✅ 수락' : '✅ Accept';
    $('btn-followup-dish').textContent = lang === 'ko' ? '🔁 후속 주문' : '🔁 Follow-up';
    $('btn-dismiss-dish').textContent = lang === 'ko' ? '🗑 무시' : '🗑 Dismiss';
    actionsEl.classList.remove('hidden');
    card.classList.remove('hidden');
    return;
  }

  actionsEl.classList.add('hidden');
  evidenceEl.classList.add('hidden');
  const chef = snapshot?.chefs.find((c) => c.id === selectedChefId);
  if (!chef) {
    card.classList.add('hidden');
    return;
  }
  const st = STATE_BADGE[chef.state];
  const secs = Math.floor(chef.runningMs / 1000);
  const modeTag = chef.synthetic ? 'DEMO' : 'LIVE';
  $('insp-title').textContent = `${st.icon} ${chef.name}`;
  $('insp-meta').textContent = `${getProviderLabel(chef.provider)} · ${modeTag} · ${st[lang]} (${secs}s)`;
  $('insp-summary').textContent = chef.summary;
  const toolLine = chef.currentTool
    ? `Tool: ${chef.currentTool}`
    : (lang === 'ko' ? '현재 대기/마무리 단계' : 'Standing by');
  $('insp-tool').textContent = chef.cwd ? `${toolLine} · ${chef.cwd}` : toolLine;

  const chefEvNodes = sessionDetailRows(chef.detail);
  // Direct VS Code workspace jump for active agents with a real local cwd
  if (chef.cwd && (chef.cwd.startsWith('/') || /^[A-Za-z]:[\\/]/.test(chef.cwd))) {
    const normalizedPath = chef.cwd.replace(/\\/g, '/');
    const uri = `vscode://file/${encodeURI(normalizedPath.replace(/^\/+/, ''))}`;
    const link = el('a', undefined, lang === 'ko' ? '↗ VS Code에서 작업 폴더 열기' : '↗ Open Workspace in VS Code');
    link.href = uri;
    chefEvNodes.push(link);
  }
  const slotKey = `${chef.station}:${chef.spotIndex}`;
  const hasCustomPos = Boolean(activeTheme && snapshot?.chefPositions && currentCustomPosition(activeTheme, snapshot.chefPositions, slotKey));
  if (hasCustomPos && activeTheme) {
    const themeId = activeTheme.id;
    const resetBtn = el('button', 'glass-btn sm', lang === 'ko' ? '↺ 기본 위치로 복원' : '↺ Reset Position');
    resetBtn.type = 'button';
    resetBtn.onclick = async () => {
      await safeFetch(`/api/chef-positions?themeId=${encodeURIComponent(themeId)}&slotKey=${encodeURIComponent(slotKey)}`, {
        method: 'DELETE',
      });
    };
    chefEvNodes.push(resetBtn);
  }
  if (chefEvNodes.length) {
    evidenceEl.replaceChildren(...chefEvNodes);
    evidenceEl.classList.remove('hidden');
  }
  card.classList.remove('hidden');
}

// Council-only stand-ins never enter snapshots, orders, activity statistics or Banter memory.
const councilCast = {
  codex: { station: 'western', species: 'cat', provider: 'codex' },
  claude: { station: 'korean', species: 'fox', provider: 'claude' },
  agy: { station: 'mexican', species: 'bunny', provider: 'antigravity' },
} as const;
let councilRun: CouncilRun | null = null;
let councilTimer: number | undefined;
const holdUntil = new Map<CouncilAgent, number>();

function syncCouncilStage(run: CouncilRun | null) {
  window.clearTimeout(councilTimer);
  if (run?.runId !== councilRun?.runId) holdUntil.clear();
  const seen = councilRun && run?.runId === councilRun.runId ? councilRun.speeches.length : 0;
  councilRun = run;
  if (!run || run.state === 'cancelled' || run.state === 'failed') {
    councilRun = null;
    if (snapshot) {
      scene.syncChefs(snapshot.chefs);
      bubbles = showBanter ? banter.onSnapshot(snapshot, Date.now(), lang) : [];
    } else bubbles = [];
    return;
  }
  const now = Date.now();
  for (const speech of run.speeches.slice(seen)) {
    if (!speech.thinking) holdUntil.set(speech.agent, now + 1700);
  }
  const cast = [...(snapshot?.chefs ?? [])];
  const lines: StageBubble[] = [];
  let refresh = Infinity;
  for (const agent of run.agents) {
    const persona = councilCast[agent];
    let chef = cast.find(c => c.provider === persona.provider);
    if (!chef) {
      let spotIndex = 0;
      while (cast.some(c => c.station === persona.station && c.spotIndex === spotIndex)) spotIndex++;
      chef = {
        ...persona, spotIndex, id: 'council-' + agent, name: councilNames[agent], synthetic: true,
        furColor: 0xe6b984, accentColor: 0xf5a99c, apronColor: 0x2c5c48, parentId: null,
        state: 'thinking', cookingAction: 'prep', currentTool: null, summary: '', cwd: null,
        runningMs: 0, stateStartedAt: now, lastEventAt: now,
      };
      cast.push(chef);
    }
    const remaining = (holdUntil.get(agent) ?? 0) - now;
    const speeches = run.speeches.filter(s => s.agent === agent);
    let speech = speeches.at(-1);
    if (speech?.thinking && remaining > 0) {
      speech = speeches.at(-2);
      refresh = Math.min(refresh, remaining);
    }
    if (speech && (run.state === 'running' || speech.phase === 'synthesis')) {
      const prior = bubbles.find(b => b.chefId === chef.id && b.agent === agent && b.text === speech.bubble);
      lines.push(prior ?? { chefId: chef.id, text: speech.bubble, agent });
    }
  }
  bubbles = lines;
  scene.syncChefs(cast);
  if (run.state === 'completed') {
    councilTimer = window.setTimeout(() => syncCouncilStage(null), (holdUntil.get(run.moderator) ?? now) + 2000 - now);
  } else if (isFinite(refresh)) {
    councilTimer = window.setTimeout(() => syncCouncilStage(run), refresh);
  }
}

const councilPanel = createCouncilPanel(run => {
  if (run || councilRun) syncCouncilStage(run);
}, () => {
  if (drawerOpen) setDrawer(false);
});

function applySnapshot(next: KitchenSnapshot): void {
  snapshot = next;
  if (next.chefPositions) scene.syncChefPositions(next.chefPositions);
  if (councilRun) syncCouncilStage(councilRun);
  else {
    if (showBanter) bubbles = banter.onSnapshot(next, Date.now(), lang);
    scene.syncChefs(next.chefs);
  }
  scene.syncDishes(next.servedDishes);
  $('stat-chefs').textContent = lang === 'ko'
    ? `📋 대기 ${next.stats.orderCount} · ⚡ 진행중 ${next.stats.cookingCount} · ✅ 완료 ${next.stats.servedCount}`
    : `📋 Queue ${next.stats.orderCount} · ⚡ Active ${next.stats.cookingCount} · ✅ Done ${next.stats.servedCount}`;

  // Browser tab badge + gentle chime ONLY for real LIVE sessions needing approval (never demo spam!)
  const liveWaitingCount = next.chefs.filter((c) => !c.synthetic && c.state === 'requires_action').length;
  const baseTitle = 'COZY HARNESS';
  document.title = liveWaitingCount > 0 ? `(❓ ${liveWaitingCount}) ${baseTitle}` : baseTitle;
  const actions = alertActions(isDesktop || isCompact ? 'off' : alertMode, prevWaitingCount, liveWaitingCount, document.hidden, notificationPermission());
  if (actions.chime) playAlertChime();
  if (actions.notify) showApprovalNotification(liveWaitingCount);
  prevWaitingCount = liveWaitingCount;
  syncDesktop(liveWaitingCount);

  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === next.mode);
  });
  renderBoard();
  renderInspector();
}

// Wire controls
document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
  btn.onclick = async () => {
    const mode = btn.dataset.mode as HarnessMode;
    await safeFetch('/api/mode', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
  };
});

document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
  btn.onclick = () => setBoardTab(btn.dataset.tab as 'orders' | 'cooking' | 'served');
});

document.querySelectorAll<HTMLButtonElement>('[data-demo]').forEach((btn) => {
  btn.onclick = async () => {
    await safeFetch('/api/demo/trigger', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: btn.dataset.demo }),
    });
  };
});

$<HTMLFormElement>('order-form').onsubmit = async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('order-input');
  const select = $<HTMLSelectElement>('order-agent');
  const title = input.value.trim();
  if (!title) return;
  const submit = $<HTMLFormElement>('order-form').querySelector<HTMLButtonElement>('button[type=submit]')!;
  if (submit.disabled) return;
  submit.disabled = true;
  const original = input.value;
  const response = await safeFetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, provider: select.value }),
  });
  submit.disabled = false;
  if (response?.ok && input.value === original) input.value = '';
  $('order-status').textContent = response?.ok ? '' : (lang === 'ko'
    ? '주문을 저장하지 못했습니다. 연결을 확인한 뒤 다시 추가해 주세요.'
    : 'Order not saved. Check the connection and submit again.');
};

$('btn-ack-dish').onclick = async () => {
  if (selectedDishId) await postDishAction(selectedDishId, 'ack');
};
$('btn-followup-dish').onclick = async () => {
  if (selectedDishId) await postDishAction(selectedDishId, 'followup');
};
$('btn-dismiss-dish').onclick = async () => {
  if (selectedDishId) await postDishAction(selectedDishId, 'dismiss');
};

$('btn-ack-all').onclick = async () => {
  selectedDishId = null;
  await safeFetch('/api/dishes/ack-all', { method: 'POST' });
};

$('btn-theme-toggle').onclick = (e) => {
  e.stopPropagation();
  setThemeMenuOpen(!themeMenuOpen);
};

document.addEventListener('click', (e) => {
  if (!themeMenuOpen) return;
  if (!(e.target as HTMLElement)?.closest('#theme-dropdown')) {
    setThemeMenuOpen(false);
  }
});

function renderShortcutsModal(): void {
  $('shortcuts-title').textContent = lang === 'ko' ? '⌨️ 키보드 단축키' : '⌨️ Keyboard Shortcuts';
  const rows: Array<[string, string, string]> = [
    ['드래그', '캐릭터 위치 이동 (자동 저장)', 'Drag chef to reposition (auto-saved)'],
    ['T', '다음 테마로 전환', 'Cycle theme'],
    ['L', '이름표 켜기 / 끄기', 'Toggle nameplates'],
    ['B', '말풍선 켜기 / 끄기', 'Toggle banter'],
    ['Shift+B', '주문표 열기 / 닫기', 'Toggle task board'],
    ['1 / 2', 'Live (실제 에이전트) / Demo (구경용 가짜 직원)', 'Live (real agents) / Demo (simulated staff)'],
    ['0', '전체 디오라마 시점', 'Reset overview camera'],
    ['?', '단축키 도움말', 'Toggle shortcuts help'],
    ['Esc', '열린 창 닫기', 'Close overlay'],
  ];
  $('shortcuts-list').replaceChildren(...rows.map(([key, ko, en]) => {
    const li = el('li');
    li.append(el('span', undefined, lang === 'ko' ? ko : en), el('kbd', undefined, key));
    return li;
  }));
}

function setHelpOpen(open: boolean): void {
  helpOpen = open;
  if (open) renderShortcutsModal();
  $('shortcuts-modal').classList.toggle('hidden', !open);
  $('btn-help').classList.toggle('active', open);
}

async function switchMode(mode: HarnessMode): Promise<void> {
  await safeFetch('/api/mode', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
}

$('btn-help').onclick = () => setHelpOpen(!helpOpen);
$('btn-close-help').onclick = () => setHelpOpen(false);
$('shortcuts-modal').onclick = (e) => {
  if (e.target === $('shortcuts-modal')) setHelpOpen(false);
};

document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement | null)?.tagName;
  const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  if (e.key === 'Escape') {
    if (helpOpen) setHelpOpen(false);
    else if (themeMenuOpen) setThemeMenuOpen(false);
    else if (councilPanel.isOpen()) councilPanel.setOpen(false);
    else if (selectedChefId || selectedDishId) {
      selectedChefId = null;
      selectedDishId = null;
      renderInspector();
    } else if (drawerOpen) {
      setDrawer(false);
    }
    return;
  }

  if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

  const k = e.key.toLowerCase();
  if (e.key === '?') {
    e.preventDefault();
    setHelpOpen(!helpOpen);
  } else if (k === 't' && themes.length > 1) {
    const idx = themes.findIndex((t) => t.id === activeTheme?.id);
    const next = themes[(idx + 1) % themes.length];
    if (next) selectTheme(next.id);
  } else if (k === 'l') {
    setLabels(!showLabels);
  } else if (k === 'b' && !e.repeat) {
    if (e.shiftKey) setDrawer(!drawerOpen);
    else toggleBanter();
  } else if (k === '1') {
    void switchMode('live');
  } else if (k === '2') {
    void switchMode('demo');
  } else if (k === '0') {
    scene.focusStation('overview');
    highlightStation('overview');
  }
});

function setLabels(on: boolean): void {
  showLabels = on;
  queueMicrotask(()=>syncDesktop(prevWaitingCount));
  $('btn-toggle-labels').classList.toggle('active', showLabels);
}

function renderBanterButton(): void {
  const button = $('btn-toggle-banter');
  button.textContent = lang === 'ko' ? '💬 말풍선' : '💬 Banter';
  button.classList.toggle('active', showBanter);
  button.setAttribute('aria-pressed', String(showBanter));
}

function setBanter(on: boolean): void {
  showBanter = on;
  queueMicrotask(()=>syncDesktop(prevWaitingCount));
  try { localStorage.setItem(BANTER_KEY, showBanter ? 'on' : 'off'); } catch {}
  if (councilRun) return renderBanterButton();
  if (showBanter && snapshot) {
    bubbles = banter.onSnapshot(snapshot, Date.now(), lang);
  } else if (!showBanter) {
    banter = createBanterEngine({ memory: banterMemory });
    bubbles = [];
    bubbleLayer.replaceChildren();
    bubbleEls.clear();
  }
  renderBanterButton();
}

function toggleBanter(): void {
  setBanter(!showBanter);
}

function setDrawer(on: boolean): void {
  if (on && councilPanel.isOpen()) councilPanel.setOpen(false);
  drawerOpen = on;
  $('btn-compact-board').setAttribute('aria-expanded', String(on));
  $('kitchen-drawer').classList.toggle('hidden', !drawerOpen);
  $('btn-toggle-drawer').classList.toggle('active', drawerOpen);
}

$('btn-toggle-labels').onclick = () => setLabels(!showLabels);
$('btn-toggle-banter').onclick = toggleBanter;
renderBanterButton();
setInterval(() => {
  if (!councilRun && showBanter && snapshot) bubbles = banter.tick(Date.now(), lang);
}, 1_000);

$('btn-alerts').onclick = () => {
  void cycleAlertMode();
};
renderAlertButton();

$('btn-compact-board').onclick = $('btn-toggle-drawer').onclick = () => {
  setDrawer(!drawerOpen);
};

$('btn-close-inspector').onclick = () => {
  selectedChefId = null;
  selectedDishId = null;
  renderInspector();
};

$('btn-lang').onclick = () => {
  lang = lang === 'ko' ? 'en' : 'ko';
  document.documentElement.lang = lang;
  councilPanel.translate();
  try { localStorage.setItem('cozy_lang',lang); } catch {}
  $('btn-compact-board').setAttribute('aria-label', lang === 'ko' ? '주문표' : 'Task Board');
  $('btn-lang').textContent = lang.toUpperCase();
  $('btn-toggle-labels').textContent = lang === 'ko' ? '🏷️ 이름표' : '🏷️ Labels';
  $('btn-toggle-drawer').textContent = lang === 'ko' ? '📋 주문표' : '📋 Tasks';
  renderBanterButton();
  renderAlertButton();
  $('served-hint').textContent = getServedHintText();
  $('btn-ack-all').textContent = lang === 'ko' ? '✨ 모두 확인' : '✨ Ack All';
  $('hdr-demo-actions').textContent = lang === 'ko' ? '⚡ 데모 이벤트 테스트' : '⚡ Demo Event Trigger';
  $('hdr-event-feed').textContent = lang === 'ko' ? '🧾 실시간 에이전트 로그' : '🧾 Live Agent Log';
  if (isWindowsApp) {
    const captions: Record<string, [string, string]> = {
      requires_action: ['❓ 승인 요청', '❓ Approval'], delegate: ['🔔 작업 위임', '🔔 Delegate'],
      done: ['✅ 작업 완료', '✅ Complete'], error: ['⚠️ 오류 발생', '⚠️ Error'],
    };
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-demo]')) {
      const pair = captions[button.dataset.demo!];
      if (pair) button.textContent = pair[lang === 'ko' ? 0 : 1];
    }
    $('btn-help').title = lang === 'ko' ? '단축키 (?)' : 'Keyboard shortcuts (?)';
    $('order-form').querySelector('button')!.textContent = lang === 'ko' ? '추가' : 'Add';
  }
  $<HTMLInputElement>('order-input').placeholder = lang === 'ko' ? '에이전트에 전달할 작업 입력…' : 'Enter task prompt for agent…';
  if (helpOpen) renderShortcutsModal();
  renderThemeBar();
  renderStationBar();
  if (snapshot) applySnapshot(snapshot);
};

document.documentElement.lang = lang;
let wantedLang = urlParams.get('lang');
try { wantedLang = localStorage.getItem('cozy_lang') ?? wantedLang; } catch {}
if ((wantedLang ?? navigator.language.split('-')[0]) !== 'ko') $('btn-lang').click();
setBoardTab(isCompact ? 'cooking' : 'served');

// ?compact=1 (used by the macOS menu bar popover): diorama only, no header or station bar.
if (isCompact) document.body.classList.add('compact');

// Controls for the macOS menu bar app (it calls these with evaluateJavaScript).
(window as unknown as { cozyHarness: unknown }).cozyHarness = {
  setTheme: (id: string) => selectTheme(id),
  setLabels: (on: boolean) => setLabels(Boolean(on)),
  setBanter: (on: boolean) => setBanter(Boolean(on)),
  setBoard: (on: boolean) => setDrawer(Boolean(on)),
  setWorkspace: () => {},
};

async function bootstrap(): Promise<void> {
  const res = await safeFetch('/api/themes');
  if (res?.ok) {
    const data = (await res.json()) as { themes?: ThemePackManifest[] };
    themes = data.themes ?? [];
  }
  let preferred = 'buffet';
  try {
    const saved = localStorage.getItem('cozy_harness_theme');
    if (saved && themes.some((t) => t.id === saved)) preferred = saved;
  } catch {}
  const asked = urlParams.get('theme');
  if (asked && themes.some((t) => t.id === asked)) preferred = asked;
  if (themes.length) selectTheme(preferred);
  else renderStationBar();
  if (urlParams.get('labels') === '1') setLabels(true);
  if (urlParams.get('board') === '1') setDrawer(true);
}

function connectWs(): void {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws${streamQuery}`);
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data) as { type: string; data?: KitchenSnapshot };
      if (msg.type === 'snapshot' && msg.data) applySnapshot(msg.data);
    } catch {}
  };
  ws.onclose = () => setTimeout(connectWs, 2000);
}

void bootstrap().then(connectWs);
