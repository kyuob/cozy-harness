import {
  STATION_BY_ID,
  type ActivityState,
  type AgentChefSlot,
  type AgentProvider,
  type ChefPositionMap,
  type ChefSpecies,
  type CookingAction,
  type CuisineStationId,
  type HarnessHookEvent,
  type HarnessMode,
  type KitchenEventLog,
  type KitchenSnapshot,
  type OrderTicket,
  type ServedDish,
} from '../shared/types.ts';
import { collectGitEvidence } from './persistence.ts';

interface ChefPersona {
  name: string;
  species: ChefSpecies;
  furColor: number;
  accentColor: number;
  apronColor: number;
}

const CHEF_PERSONAS: readonly ChefPersona[] = [
  { name: 'Ruby', species: 'cat', furColor: 0xc74855, accentColor: 0xf7a8a8, apronColor: 0x2c5c48 },
  { name: 'Nera', species: 'cat', furColor: 0x383138, accentColor: 0xe6b557, apronColor: 0x3b5475 },
  { name: 'Kitty', species: 'cat', furColor: 0xe6b984, accentColor: 0xf5a99c, apronColor: 0xb83c32 },
  { name: 'Nabi', species: 'fox', furColor: 0xe38444, accentColor: 0xfff0d9, apronColor: 0x2d4d6e },
  { name: 'Mochi', species: 'bunny', furColor: 0xf4ede4, accentColor: 0xf7b2bc, apronColor: 0x5c856e },
  { name: 'Baekgu', species: 'dog', furColor: 0xf0dcb9, accentColor: 0xf2b0a0, apronColor: 0xa64d3a },
  { name: 'Bori', species: 'redpanda', furColor: 0xc4582f, accentColor: 0xf7e6cf, apronColor: 0x3a6152 },
  { name: 'Koko', species: 'bear', furColor: 0x8c6244, accentColor: 0xe8cfb4, apronColor: 0x7d3640 },
  { name: 'Lulu', species: 'otter', furColor: 0x7a6558, accentColor: 0xe8d5c1, apronColor: 0x3b6e75 },
];

const WEIGHTED_STATIONS: readonly CuisineStationId[] = [
  'korean', 'western', 'korean', 'western', 'mexican',
  'southeast', 'mexican', 'korean', 'western', 'southeast',
  'chinese', 'japanese', 'pass',
];

const MAX_SLOTS = 64;
const MAX_SUMMARY_LEN = 200;
const MAX_NAME_LEN = 64;
const MAX_CWD_LEN = 1024;
const DUPLICATE_DISH_WINDOW_MS = 3000;

function sanitizeText(raw: string | null | undefined, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function normalizeCwd(raw: string | null | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CWD_LEN) return undefined;
  return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed;
}

function extractTrailingSeq(id: string): number {
  const m = /(\d+)$/.exec(id);
  return m ? Number(m[1]) : 0;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function classifyToolToCookingAction(toolName?: string | null): CookingAction {
  if (!toolName) return 'prep';
  const t = toolName.toLowerCase();
  if (/(subagent|task|agent|swarm|delegate|dispatch)/.test(t)) return 'expedite';
  if (/(edit|write|patch|create|apply|replace)/.test(t)) return 'sear';
  if (/(bash|command|run|exec|build|deploy|compile)/.test(t)) return 'simmer';
  if (/(test|lint|check|verify|audit|review)/.test(t)) return 'taste';
  if (/(read|grep|glob|search|find|list|inspect|web)/.test(t)) return 'prep';
  return 'plate';
}

export function classifyProviderLabel(provider: AgentProvider): string {
  switch (provider) {
    case 'claude': return 'Claude';
    case 'codex': return 'Codex';
    case 'antigravity': return 'Antigravity';
    case 'gemini': return 'Gemini';
    default: return 'Agent';
  }
}

export class KitchenHarnessState {
  private readonly slots = new Map<string, AgentChefSlot>();
  private readonly lastAccruedAt = new Map<string, number>();
  private readonly turnStartRunningMs = new Map<string, number>();
  private readonly turnTools = new Map<string, Set<string>>();
  private readonly lastTaskLabel = new Map<string, string>();
  private readonly lastDishAt = new Map<string, number>();
  private readonly orders = new Map<string, OrderTicket>();
  private readonly servedDishes = new Map<string, ServedDish>();
  private readonly chefPositions: ChefPositionMap = {};
  private readonly events: KitchenEventLog[] = [];
  private mode: HarnessMode = 'live';
  private eventSeq = 0;
  private orderSeq = 0;
  private dishSeq = 0;

  getMode(): HarnessMode {
    return this.mode;
  }

  setMode(next: HarnessMode): void {
    this.mode = next;
  }

  private pickStationAndSpot(
    sessionId: string,
    preferred: CuisineStationId | undefined,
    synthetic: boolean,
  ): { station: CuisineStationId; spotIndex: number } {
    const validPreferred = preferred && STATION_BY_ID.has(preferred) ? preferred : undefined;
    const occupied = new Set<string>();
    for (const s of this.slots.values()) {
      // Live sessions ignore synthetic demo chefs when picking spots so real agents never collide in Live mode.
      if (!synthetic && s.synthetic) continue;
      occupied.add(`${s.station}:${s.spotIndex}`);
    }
    const hash = hashString(sessionId);
    const rotated: CuisineStationId[] = validPreferred
      ? [validPreferred, ...WEIGHTED_STATIONS]
      : [
          ...WEIGHTED_STATIONS.slice(hash % WEIGHTED_STATIONS.length),
          ...WEIGHTED_STATIONS.slice(0, hash % WEIGHTED_STATIONS.length),
        ];

    for (const stationId of rotated) {
      const meta = STATION_BY_ID.get(stationId);
      if (!meta) continue;
      for (let i = 0; i < meta.chefSpots.length; i++) {
        if (!occupied.has(`${stationId}:${i}`)) {
          return { station: stationId, spotIndex: i };
        }
      }
    }
    const fallback = validPreferred ?? WEIGHTED_STATIONS[hash % WEIGHTED_STATIONS.length]!;
    return { station: fallback, spotIndex: 0 };
  }

  private accumulateRunningMs(slot: AgentChefSlot, now: number): void {
    const since = this.lastAccruedAt.get(slot.id) ?? slot.stateStartedAt;
    if (slot.state === 'working' || slot.state === 'thinking' || slot.state === 'delegating') {
      slot.runningMs += Math.max(0, now - since);
    }
    if (now > since) {
      this.lastAccruedAt.set(slot.id, now);
    }
  }

  private cleanupSlotMeta(id: string): void {
    this.slots.delete(id);
    this.lastAccruedAt.delete(id);
    this.turnStartRunningMs.delete(id);
    this.turnTools.delete(id);
    this.lastTaskLabel.delete(id);
    this.lastDishAt.delete(id);
  }

  private ensureSlot(event: HarnessHookEvent, now: number, synthetic = false): AgentChefSlot | null {
    const existing = this.slots.get(event.sessionId);
    if (existing) {
      const nextCwd = normalizeCwd(event.cwd);
      if (nextCwd) existing.cwd = nextCwd;
      if (event.parentId !== undefined) existing.parentId = event.parentId;
      return existing;
    }
    if (this.slots.size >= MAX_SLOTS) {
      // Evict oldest synthetic slot first; if all live, refuse new slot to protect memory.
      let victim: AgentChefSlot | null = null;
      for (const s of this.slots.values()) {
        if (s.synthetic && (!victim || s.lastEventAt < victim.lastEventAt)) victim = s;
      }
      if (!victim) return null;
      this.cleanupSlotMeta(victim.id);
    }
    const hash = hashString(event.sessionId);
    const persona = CHEF_PERSONAS[hash % CHEF_PERSONAS.length]!;
    const { station, spotIndex } = this.pickStationAndSpot(event.sessionId, event.station, synthetic);
    const provider = event.provider ?? 'custom';
    const cleanName = sanitizeText(event.name, MAX_NAME_LEN) ?? `${persona.name} (${classifyProviderLabel(provider)})`;
    const slot: AgentChefSlot = {
      id: event.sessionId,
      name: cleanName,
      provider,
      species: persona.species,
      furColor: persona.furColor,
      accentColor: persona.accentColor,
      apronColor: persona.apronColor,
      station,
      spotIndex,
      parentId: event.parentId ?? null,
      state: 'idle',
      cookingAction: 'rest',
      currentTool: null,
      summary: sanitizeText(event.summary, MAX_SUMMARY_LEN) ?? 'Ready at the station',
      cwd: normalizeCwd(event.cwd) ?? null,
      runningMs: 0,
      stateStartedAt: now,
      lastEventAt: now,
      synthetic,
    };
    this.slots.set(event.sessionId, slot);
    this.lastAccruedAt.set(event.sessionId, now);
    this.turnStartRunningMs.set(event.sessionId, 0);
    return slot;
  }

  private pushLog(slot: AgentChefSlot, message: string, now: number): void {
    this.events.unshift({
      id: `ev_${++this.eventSeq}`,
      timestamp: now,
      chefId: slot.id,
      chefName: slot.name,
      provider: slot.provider,
      station: slot.station,
      state: slot.state,
      message,
      synthetic: slot.synthetic,
    });
    if (this.events.length > 60) this.events.length = 60;
  }

  applyEvent(event: HarnessHookEvent, synthetic = false): AgentChefSlot | null {
    const now = event.timestamp ?? Date.now();
    if (event.kind === 'turn_end' && event.taskId) {
      const existing = [...this.servedDishes.values()].find(dish =>
        dish.chefId === event.sessionId && dish.taskId === event.taskId && !!dish.synthetic === synthetic);
      if (existing) {
        if (event.checks) existing.checks = event.checks;
        const report = sanitizeText(event.detail?.report ?? event.summary, MAX_SUMMARY_LEN);
        if (report) {
          existing.detail = { ...existing.detail, report };
          existing.summary = report;
        }
        return this.slots.get(event.sessionId) ?? null;
      }
    }
    if (event.kind === 'session_end') {
      const existing = this.slots.get(event.sessionId);
      if (existing) {
        this.accumulateRunningMs(existing, now);
        this.cleanupSlotMeta(event.sessionId);
      }
      return null;
    }

    const slot = this.ensureSlot(event, now, synthetic);
    if (!slot) return null;

    const prevState = slot.state;
    this.accumulateRunningMs(slot, now);
    slot.lastEventAt = now;

    const cleanSummary = sanitizeText(event.summary, MAX_SUMMARY_LEN);
    const cleanTool = sanitizeText(event.toolName, 64);

    const request = sanitizeText(event.detail?.request, MAX_SUMMARY_LEN);
    const activity = sanitizeText(event.detail?.activity, MAX_SUMMARY_LEN);
    const report = sanitizeText(event.detail?.report, MAX_SUMMARY_LEN);
    if (prevState === 'done' && event.kind === 'turn_start' && !report) slot.detail = undefined;
    if (request && (slot.detail?.request !== request || prevState === 'done')) slot.detail = { request };
    if (activity || report || cleanTool) {
      slot.detail = { ...slot.detail };
      if (activity || cleanTool) slot.detail.activity = activity ?? cleanTool;
      if (report) slot.detail.report = report;
    }

    const transition = (state: ActivityState, action: CookingAction, summary: string, tool: string | null = slot.currentTool) => {
      if (slot.state !== state) slot.stateStartedAt = now;
      slot.state = state;
      slot.cookingAction = action;
      slot.currentTool = tool;
      slot.summary = summary;
    };

    switch (event.kind) {
      case 'session_start':
        transition('idle', 'rest', cleanSummary ?? 'Session started', null);
        this.pushLog(slot, slot.summary, now);
        break;
      case 'turn_start':
        if (prevState === 'idle' || prevState === 'done' || prevState === 'error') {
          this.turnStartRunningMs.set(slot.id, slot.runningMs);
          this.turnTools.delete(slot.id);
        }
        // Auto-link any queued order whose cwd matches this live session's cwd!
        if (!synthetic && slot.cwd) {
          for (const [oid, ord] of this.orders) {
            if (!ord.synthetic && ord.cwd && ord.cwd === slot.cwd) {
              this.orders.delete(oid);
              this.lastTaskLabel.set(slot.id, ord.title);
              break;
            }
          }
        }
        if (cleanSummary && cleanSummary !== 'Planning next step…' && cleanSummary !== 'New task received') {
          this.lastTaskLabel.set(slot.id, cleanSummary);
        }
        transition('thinking', 'prep', cleanSummary ?? 'Analyzing task…', null);
        this.pushLog(slot, slot.summary, now);
        break;
      case 'tool_start': {
        const action = classifyToolToCookingAction(cleanTool);
        const state: ActivityState = action === 'expedite' ? 'delegating' : 'working';
        const label = cleanSummary ?? (cleanTool ? `Using ${cleanTool}` : 'Working on task');
        if (cleanTool) {
          let tset = this.turnTools.get(slot.id);
          if (!tset) {
            tset = new Set<string>();
            this.turnTools.set(slot.id, tset);
          }
          if (tset.size < 8) tset.add(cleanTool);
        }
        if (cleanSummary) this.lastTaskLabel.set(slot.id, cleanSummary);
        transition(state, action, label, cleanTool ?? null);
        this.pushLog(slot, label, now);
        break;
      }
      case 'tool_end':
        transition('thinking', 'taste', cleanSummary ?? 'Reviewing tool output…', null);
        break;
      case 'delegate':
        transition('delegating', 'expedite', cleanSummary ?? 'Delegating to subagent', cleanTool ?? 'subagent');
        this.pushLog(slot, slot.summary, now);
        break;
      case 'requires_action':
        transition('requires_action', 'rest', cleanSummary ?? 'Waiting for user approval', cleanTool ?? slot.currentTool);
        this.pushLog(slot, slot.summary, now);
        break;
      case 'turn_end': {
        const finalSummary = slot.detail?.report ?? cleanSummary ?? 'Task completed';
        transition('done', 'plate', finalSummary, null);
        const lastAt = this.lastDishAt.get(slot.id) ?? -Infinity;
        // Subagents roll up into parent logs instead of flooding the central hub.
        if (!slot.parentId && (event.taskId || (prevState !== 'done' && now - lastAt > DUPLICATE_DISH_WINDOW_MS))) {
          // The transcript watcher may have reported the same completion before the richer hook.
          const recent = event.taskId && prevState === 'done' && now >= lastAt && now - lastAt <= DUPLICATE_DISH_WINDOW_MS
            ? [...this.servedDishes.values()].find(d => d.chefId === slot.id && d.completedAt === lastAt && !d.taskId)
            : undefined;
          const dish = recent ?? this.plateServedDish(slot, slot.detail?.report ?? cleanSummary, now, synthetic);
          if (slot.detail) dish.detail = { ...slot.detail };
          if (slot.detail?.report) dish.summary = slot.detail.report;
          if (event.taskId) dish.taskId = event.taskId;
          if (event.checks) dish.checks = event.checks;
          this.lastDishAt.set(slot.id, now);
        }
        this.turnStartRunningMs.set(slot.id, slot.runningMs);
        this.turnTools.delete(slot.id);
        this.pushLog(slot, slot.summary, now);
        break;
      }
      case 'error':
        transition('error', 'rest', cleanSummary ?? 'Error encountered — retrying', cleanTool ?? null);
        this.pushLog(slot, slot.summary, now);
        break;
    }

    return slot;
  }

  private pickFreeTableSlot(synthetic: boolean): number {
    const used = new Set<number>();
    for (const d of this.servedDishes.values()) used.add(d.tableSlot);
    for (let i = 0; i < 10; i++) {
      if (!used.has(i)) return i;
    }
    // Never silently delete unacknowledged LIVE dishes; recycle oldest synthetic dish if any exists.
    let oldestSynth: ServedDish | null = null;
    for (const d of this.servedDishes.values()) {
      if (d.synthetic && (!oldestSynth || d.completedAt < oldestSynth.completedAt)) {
        oldestSynth = d;
      }
    }
    if (oldestSynth) {
      this.servedDishes.delete(oldestSynth.id);
      return oldestSynth.tableSlot;
    }
    // If all 10 slots are unacknowledged live dishes, place new live dish in overflow slot index (still kept in servedDishes!).
    return synthetic ? 9 : this.servedDishes.size;
  }

  private plateServedDish(slot: AgentChefSlot, explicitSummary: string | undefined, now: number, synthetic: boolean): ServedDish {
    const defaultTitle = '작업 완료';
    const isGeneric = !explicitSummary || explicitSummary === 'Task completed' || explicitSummary === 'Order up! Served on the buffet ✨';
    const cwdBase = slot.cwd ? slot.cwd.split(/[\\/]/).filter(Boolean).pop() : undefined;
    const rawTitle = !isGeneric
      ? explicitSummary!
      : (this.lastTaskLabel.get(slot.id) ?? (cwdBase ? `${cwdBase} 작업 완료` : defaultTitle));
    const cleanTitle = rawTitle
      .replace(/^완성!\s*/u, '')
      .replace(/\s*✨$/u, '')
      .trim() || defaultTitle;
    const turnMs = Math.max(0, slot.runningMs - (this.turnStartRunningMs.get(slot.id) ?? 0));
    const toolsUsed = [...(this.turnTools.get(slot.id) ?? [])];
    const git = !synthetic ? collectGitEvidence(slot.cwd) : { branch: null, changedFiles: [], vscodeUri: null };
    const dish: ServedDish = {
      id: `${synthetic ? 'demo_dish' : 'dish'}_${++this.dishSeq}`,
      chefId: slot.id,
      chefName: slot.name,
      provider: slot.provider,
      station: slot.station,
      dishTitle: cleanTitle.slice(0, 48),
      summary: explicitSummary ?? slot.summary,
      completedAt: now,
      runningMs: turnMs > 0 ? turnMs : slot.runningMs,
      tableSlot: this.pickFreeTableSlot(synthetic),
      cwd: slot.cwd,
      branch: git.branch,
      changedFiles: git.changedFiles,
      toolsUsed,
      vscodeUri: git.vscodeUri,
      synthetic,
    };
    this.servedDishes.set(dish.id, dish);
    return dish;
  }

  addOrder(
    title: string,
    station: CuisineStationId = 'korean',
    synthetic = false,
    now = Date.now(),
    extra?: { provider?: AgentProvider; cwd?: string | null; prompt?: string | null },
  ): OrderTicket {
    const validStation = STATION_BY_ID.has(station) ? station : 'korean';
    const clean = sanitizeText(title, 80) ?? '새 작업';
    const order: OrderTicket = {
      id: `${synthetic ? 'demo_ord' : 'ord'}_${++this.orderSeq}`,
      title: clean,
      provider: extra?.provider ?? 'claude',
      station: validStation,
      cwd: normalizeCwd(extra?.cwd) ?? null,
      prompt: sanitizeText(extra?.prompt, 240) ?? null,
      createdAt: now,
      synthetic,
    };
    this.orders.set(order.id, order);
    return order;
  }

  removeOrder(orderId: string): boolean {
    return this.orders.delete(orderId);
  }

  acknowledgeDish(dishId: string): boolean {
    return this.servedDishes.delete(dishId);
  }

  dismissDish(dishId: string, now = Date.now()): boolean {
    const dish = this.servedDishes.get(dishId);
    if (!dish) return false;
    this.servedDishes.delete(dishId);
    this.events.unshift({
      id: `ev_${++this.eventSeq}`,
      timestamp: now,
      chefId: dish.chefId,
      chefName: dish.chefName,
      provider: dish.provider,
      station: dish.station,
      state: 'idle',
      message: `무시됨 (Dismissed): ${dish.dishTitle}`,
      synthetic: dish.synthetic,
    });
    if (this.events.length > 60) this.events.length = 60;
    return true;
  }

  followupDish(dishId: string, now = Date.now()): OrderTicket | null {
    const dish = this.servedDishes.get(dishId);
    if (!dish) return null;
    this.servedDishes.delete(dishId);
    return this.addOrder(
      `후속: ${dish.dishTitle}`,
      dish.station,
      !!dish.synthetic,
      now,
      { provider: dish.provider, cwd: dish.cwd ?? null, prompt: `Follow up on "${dish.dishTitle}": ` },
    );
  }

  setChefPosition(themeId: string, slotKey: string, x: number, y: number, rev?: string): boolean {
    if (!/^[a-z0-9_-]{1,32}$/.test(themeId)) return false;
    if (!/^(korean|western|mexican|southeast|chinese|japanese|pass):\d{1,2}$/.test(slotKey)) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (rev !== undefined && !/^[a-f0-9]{8,40}$/.test(rev)) return false;
    const cx = Math.round(Math.min(0.97, Math.max(0.03, x)) * 10000) / 10000;
    const cy = Math.round(Math.min(0.97, Math.max(0.03, y)) * 10000) / 10000;
    if (!this.chefPositions[themeId]) this.chefPositions[themeId] = {};
    this.chefPositions[themeId]![slotKey] = rev ? { x: cx, y: cy, rev } : { x: cx, y: cy };
    return true;
  }

  resetChefPositions(themeId?: string, slotKey?: string): boolean {
    if (!themeId) {
      const hadAny = Object.keys(this.chefPositions).length > 0;
      for (const k of Object.keys(this.chefPositions)) delete this.chefPositions[k];
      return hadAny;
    }
    const bucket = this.chefPositions[themeId];
    if (!bucket) return false;
    if (slotKey) {
      if (!(slotKey in bucket)) return false;
      delete bucket[slotKey];
      if (Object.keys(bucket).length === 0) delete this.chefPositions[themeId];
      return true;
    }
    delete this.chefPositions[themeId];
    return true;
  }

  private cloneChefPositions(): ChefPositionMap {
    const out: ChefPositionMap = {};
    for (const [t, slots] of Object.entries(this.chefPositions)) {
      out[t] = {};
      for (const [k, pos] of Object.entries(slots)) out[t]![k] = pos.rev ? { x: pos.x, y: pos.y, rev: pos.rev } : { x: pos.x, y: pos.y };
    }
    return out;
  }

  hydrate(data: { orders: OrderTicket[]; servedDishes: ServedDish[]; chefPositions?: ChefPositionMap }): void {
    for (const o of data.orders) {
      if (o?.id && !this.orders.has(o.id)) {
        this.orders.set(o.id, o);
        this.orderSeq = Math.max(this.orderSeq, extractTrailingSeq(o.id));
      }
    }
    for (const d of data.servedDishes) {
      if (d?.id && !this.servedDishes.has(d.id)) {
        this.servedDishes.set(d.id, d);
        this.dishSeq = Math.max(this.dishSeq, extractTrailingSeq(d.id));
      }
    }
    if (data.chefPositions) {
      for (const [themeId, slots] of Object.entries(data.chefPositions)) {
        for (const [slotKey, pos] of Object.entries(slots)) {
          this.setChefPosition(themeId, slotKey, pos.x, pos.y);
        }
      }
    }
  }

  exportPersisted(): { orders: OrderTicket[]; servedDishes: ServedDish[]; chefPositions: ChefPositionMap } {
    return {
      orders: [...this.orders.values()].filter((o) => !o.synthetic),
      servedDishes: [...this.servedDishes.values()].filter((d) => !d.synthetic),
      chefPositions: this.cloneChefPositions(),
    };
  }

  acknowledgeAllDishes(): number {
    let removed = 0;
    for (const [id, dish] of this.servedDishes) {
      const visible = this.mode === 'demo' ? !!dish.synthetic : !dish.synthetic;
      if (visible) {
        this.servedDishes.delete(id);
        removed++;
      }
    }
    return removed;
  }

  sweepStale(now = Date.now(), maxIdleMs = 15 * 60 * 1000): boolean {
    let changed = false;
    for (const [id, slot] of this.slots) {
      if (slot.synthetic) continue;
      if (now - slot.lastEventAt > maxIdleMs) {
        this.cleanupSlotMeta(id);
        changed = true;
      } else if ((slot.state === 'working' || slot.state === 'thinking') && now - slot.lastEventAt > 45_000) {
        this.accumulateRunningMs(slot, now);
        slot.state = 'idle';
        slot.cookingAction = 'rest';
        slot.stateStartedAt = now;
        this.lastAccruedAt.set(id, now);
        changed = true;
      }
    }
    return changed;
  }

  clearSynthetic(): void {
    for (const [id, slot] of this.slots) {
      if (slot.synthetic) this.cleanupSlotMeta(id);
    }
    for (const [id, ord] of this.orders) {
      if (ord.synthetic) this.orders.delete(id);
    }
    for (const [id, dish] of this.servedDishes) {
      if (dish.synthetic) this.servedDishes.delete(id);
    }
  }

  hasLiveSessions(): boolean {
    for (const slot of this.slots.values()) {
      if (!slot.synthetic) return true;
    }
    return false;
  }

  snapshot(now = Date.now(), mode = this.mode): KitchenSnapshot {
    const filterByMode = <T extends { synthetic?: boolean }>(items: T[]): T[] =>
      mode === 'demo' ? items.filter((s) => s.synthetic) : items.filter((s) => !s.synthetic);

    const visible = filterByMode([...this.slots.values()]);
    const visibleOrders = filterByMode([...this.orders.values()]).sort((a, b) => b.createdAt - a.createdAt);
    const visibleDishes = filterByMode([...this.servedDishes.values()]).sort((a, b) => b.completedAt - a.completedAt);
    const visibleEvents = filterByMode(this.events).slice(0, 20);

    let cookingCount = 0;
    let waitingCount = 0;
    let idleCount = 0;
    let liveCount = 0;
    let demoCount = 0;
    for (const s of visible) {
      if (s.state === 'working' || s.state === 'thinking' || s.state === 'delegating' || s.state === 'error') cookingCount++;
      if (s.state === 'requires_action') waitingCount++;
      if (s.state === 'idle') idleCount++;
      if (s.synthetic) demoCount++;
      else liveCount++;
    }

    return {
      mode,
      now,
      chefs: visible,
      orders: visibleOrders,
      servedDishes: visibleDishes,
      events: visibleEvents,
      chefPositions: this.cloneChefPositions(),
      stats: {
        activeCount: visible.length,
        cookingCount,
        waitingCount,
        orderCount: visibleOrders.length + waitingCount + idleCount,
        servedCount: visibleDishes.length,
        liveCount,
        demoCount,
      },
    };
  }
}
