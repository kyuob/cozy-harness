import dialogue from './banter-lines.json';
import { createBanterMemoryStore, relationshipTier } from './banter-memory.ts';
import type { ActivityState, AgentChefSlot, AgentProvider, HarnessMode, KitchenSnapshot, ServedDish } from './types.ts';

type Lang = 'ko' | 'en';
type Trigger = keyof typeof dialogue;
type PeerTrigger = 'peer_react_done' | 'peer_react_error';
type AlertTrigger = 'requires_action' | 'error';
type Placeholder = 'name' | 'provider' | 'tool' | 'peer' | 'files' | 'checks' | 'count';
type Dialogue = Record<Lang, string[]>;

export interface BanterBubble {
  chefId: string;
  trigger: Trigger;
  text: string;
  expiresAt: number;
}

const PRIORITY: Record<Trigger, number> = {
  requires_action: 3,
  error: 2,
  done: 1,
  done_evidence: 1,
  peer_react_done: 1,
  peer_react_done_t1: 1,
  peer_react_done_t2: 1,
  peer_react_rescue: 1,
  peer_react_error: 1,
  daily_recap_lead: 1,
  daily_recap_reply: 1,
  work_start: 0,
  long_think: 0,
};

const COOLDOWN = {
  live: { chef: 16_000, global: 4_500 },
  demo: { chef: 22_000, global: 7_000 },
};
const COMPLETION_DEBOUNCE = 8_000;
const PEER_DELAY = 1_400;
const PEER_WINDOW = 12_000;
const RESCUE_WINDOW = 10 * 60_000;
const RECAP_REPLY_DELAY = 1_600;
const BUBBLE_LIFETIME = 5_200;
const DONE_REACTIONS = ['peer_react_done', 'peer_react_done_t1', 'peer_react_done_t2'] as const;

const PROVIDER: Record<AgentProvider, string> = {
  claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini', custom: 'Agent',
};

function selectLine(
  trigger: Trigger, chef: AgentChefSlot, lang: Lang, random: () => number,
  values: Partial<Record<Placeholder, string>>,
): string {
  const group: { default: Dialogue } & Partial<Record<AgentProvider, Dialogue>> = dialogue[trigger];
  const data = { name: chef.name, provider: PROVIDER[chef.provider], tool: chef.currentTool, ...values };
  if (lang === 'en') {
    if (data.files) data.files += data.files === '1' ? ' file' : ' files';
    if (data.checks) data.checks += data.checks === '1' ? ' check' : ' checks';
  }
  const render = (templates: string[]) => templates.flatMap((template) => {
    let complete = true;
    const line = template.replace(/\{(name|provider|tool|peer|files|checks|count)\}/g, (_, key: Placeholder) => {
      const value = data[key]?.trim().replace(/\s+/gu, ' ');
      if (!value) complete = false;
      return value ?? '';
    });
    return complete && Array.from(line).length <= (lang === 'ko' ? 48 : 64) ? [line] : [];
  });
  const flavored = render(group[chef.provider]?.[lang] ?? []);
  const lines = flavored.length ? flavored : render(group.default[lang]);
  return lines[Math.floor(random() * lines.length)]!;
}

function evidence(dish: ServedDish): Partial<Record<'files' | 'checks', string>> {
  const files = dish.changedFiles?.length;
  const checks = dish.checks?.filter((check) => check.status === 'passed').length;
  return { files: files ? String(files) : undefined, checks: checks ? String(checks) : undefined };
}

interface Candidate {
  chef: AgentChefSlot;
  trigger: Trigger;
  values?: Partial<Record<Placeholder, string>>;
}

interface PeerReaction {
  sourceId: string;
  trigger: PeerTrigger;
  dueAt: number;
  completion?: {
    cwd: string;
    credited: Set<AgentProvider>;
    rescued: Set<AgentProvider>;
  };
}

export function createBanterEngine({ now = Date.now, random = Math.random, memory = createBanterMemoryStore({ now }) } = {}) {
  let mode: HarnessMode | undefined;
  let activeCount = 0;
  let approvalWaiting = false;
  let chefs = new Map<string, AgentChefSlot>();
  let previousStates = new Map<string, ActivityState>();
  let sawLiveSnapshot = false;
  const seenDishes = new Set<string>();
  const recentErrors = new Map<string, Map<AgentProvider, number>>();
  const completionTimes = new Map<string, number>();
  const longThinkSpoken = new Map<string, number>();
  const pendingAlerts = new Map<string, AlertTrigger>();
  let reactions: PeerReaction[] = [];
  let recapReply: { chefId: string; peer: string; dueAt: number } | undefined;
  const lastChefSpeech = new Map<string, number>();
  let lastSpeech = -Infinity;
  let bubbles: BanterBubble[] = [];

  function speak({ chef, trigger, values }: Candidate, at: number, lang: Lang): boolean {
    if (!mode || (approvalWaiting && trigger !== 'requires_action')) return false;
    const recap = trigger === 'daily_recap_lead' || trigger === 'daily_recap_reply';
    const cooldown = COOLDOWN[mode];
    const factor = activeCount >= 4 ? 1.6 : 1;
    if (!recap && (at - lastSpeech < cooldown.global * factor ||
        at - (lastChefSpeech.get(chef.id) ?? -Infinity) < cooldown.chef * factor)) return false;

    // The renderer displays one bubble per chef, even during the recap exchange.
    if (recap) bubbles = bubbles.filter((bubble) => bubble.chefId !== chef.id);
    if (bubbles.length >= 2) {
      // Prefer evicting the oldest bubble among those with the lowest priority.
      const weakest = bubbles.reduce((a, b) => PRIORITY[a.trigger] <= PRIORITY[b.trigger] ? a : b);
      if (!recap && PRIORITY[weakest.trigger] >= PRIORITY[trigger]) return false;
      bubbles = bubbles.filter((bubble) => bubble !== weakest);
    }

    bubbles.push({
      chefId: chef.id,
      trigger,
      text: selectLine(trigger, chef, lang, random, values ?? {}),
      expiresAt: at + (trigger === 'requires_action' ? 7_500 : BUBBLE_LIFETIME),
    });
    lastSpeech = at;
    lastChefSpeech.set(chef.id, at);
    return true;
  }

  function trackErrors(at: number): void {
    for (const [cwd, errors] of recentErrors) {
      for (const [provider, time] of errors) {
        if (at - time > RESCUE_WINDOW) errors.delete(provider);
      }
      if (!errors.size) recentErrors.delete(cwd);
    }
    for (const chef of chefs.values()) {
      if (chef.state !== 'error' || !chef.cwd || previousStates.get(chef.id) === 'error') continue;
      const time = previousStates.has(chef.id) ? at : Math.min(at, chef.stateStartedAt);
      if (at - time > RESCUE_WINDOW) continue;
      const errors = recentErrors.get(chef.cwd) ?? new Map<AgentProvider, number>();
      errors.set(chef.provider, Math.max(time, errors.get(chef.provider) ?? -Infinity));
      recentErrors.set(chef.cwd, errors);
    }
  }

  function recordCompletion(chef: AgentChefSlot, at: number): PeerReaction['completion'] {
    if (mode !== 'live' || !chef.cwd) return;
    const credited = new Set<AgentProvider>();
    const rescued = new Set(recentErrors.get(chef.cwd)?.keys());
    rescued.delete(chef.provider);
    for (const peer of chefs.values()) {
      if (peer.provider !== chef.provider && peer.cwd === chef.cwd &&
          (peer.state === 'working' || peer.state === 'thinking' || peer.state === 'delegating')) {
        credited.add(peer.provider);
      }
    }
    for (const provider of new Set([...credited, ...rescued])) {
      memory.recordPair(chef.provider, provider, credited.has(provider), rescued.has(provider), at);
    }
    return { cwd: chef.cwd, credited, rescued };
  }

  function speakReaction(reaction: PeerReaction, source: AgentChefSlot, peer: AgentChefSlot, at: number, lang: Lang): boolean {
    const completion = reaction.completion;
    const related = completion && peer.cwd === completion.cwd && peer.provider !== source.provider;
    const rescuedPeer = related && completion.rescued.has(peer.provider);
    if (peer.id === source.id || peer.state === 'requires_action' || (peer.state === 'error' && !rescuedPeer)) return false;
    if (mode !== 'demo' && (!source.cwd || source.cwd !== peer.cwd)) return false;

    let trigger: Trigger = reaction.trigger;
    const credit = related && !completion.credited.has(peer.provider);
    if (related) {
      if (completion.rescued.size) {
        trigger = 'peer_react_rescue';
      } else {
        const pair = memory.getPair(source.provider, peer.provider, at);
        const tier = relationshipTier({
          sharedDone: (pair?.sharedDone ?? 0) + Number(credit),
          errorRescues: pair?.errorRescues ?? 0,
        });
        trigger = DONE_REACTIONS[tier];
      }
    }
    if (!speak({ chef: peer, trigger, values: { peer: source.name } }, at, lang)) return false;
    if (credit) memory.recordPair(source.provider, peer.provider, true, false, at);
    return true;
  }

  function flush(at: number, lang: Lang, candidates: Candidate[] = []): readonly BanterBubble[] {
    bubbles = bubbles.filter((bubble) => {
      const chef = chefs.get(bubble.chefId);
      return chef && bubble.expiresAt > at &&
        (!approvalWaiting || bubble.trigger === 'requires_action') &&
        (bubble.trigger !== 'requires_action' || chef.state === 'requires_action');
    });

    for (const candidate of candidates.filter(({ trigger }) => trigger === 'daily_recap_lead')) speak(candidate, at, lang);
    if (recapReply && (approvalWaiting || at >= recapReply.dueAt - RECAP_REPLY_DELAY + BUBBLE_LIFETIME)) {
      recapReply = undefined;
    }
    if (recapReply && at >= recapReply.dueAt) {
      const chef = chefs.get(recapReply.chefId);
      if (chef) speak({ chef, trigger: 'daily_recap_reply', values: { peer: recapReply.peer } }, at, lang);
      recapReply = undefined;
    }

    for (const [id, trigger] of pendingAlerts) {
      const chef = chefs.get(id);
      if (chef?.state === trigger) candidates.push({ chef, trigger });
      else pendingAlerts.delete(id);
    }
    const workStarts = candidates.filter(({ trigger }) => trigger === 'work_start');
    for (const candidate of candidates.filter(({ trigger }) => trigger !== 'work_start' && trigger !== 'daily_recap_lead')
      .sort((a, b) => PRIORITY[b.trigger] - PRIORITY[a.trigger])) {
      if (speak(candidate, at, lang) && (candidate.trigger === 'requires_action' || candidate.trigger === 'error')) {
        pendingAlerts.delete(candidate.chef.id);
      }
    }

    reactions = approvalWaiting ? [] : reactions.filter((reaction) => {
      const source = chefs.get(reaction.sourceId);
      if (!source || at >= reaction.dueAt + PEER_WINDOW) return false;
      if (at < reaction.dueAt) return true;
      const peers = [...chefs.values()];
      if (reaction.completion?.rescued.size) {
        peers.sort((a, b) => Number(a.provider === source.provider) - Number(b.provider === source.provider));
      }
      for (const peer of peers) {
        if (speakReaction(reaction, source, peer, at, lang)) return false;
      }
      return true;
    });

    for (const candidate of workStarts) speak(candidate, at, lang);
    for (const chef of chefs.values()) {
      if (chef.state === 'thinking' && at - chef.stateStartedAt >= 25_000 &&
          longThinkSpoken.get(chef.id) !== chef.stateStartedAt && speak({ chef, trigger: 'long_think' }, at, lang)) {
        longThinkSpoken.set(chef.id, chef.stateStartedAt);
      }
    }
    return bubbles;
  }

  function onSnapshot(next: KitchenSnapshot, at = now(), lang: Lang = 'ko'): readonly BanterBubble[] {
    const newMode = next.mode !== mode;
    if (newMode) {
      mode = next.mode;
      previousStates.clear();
      pendingAlerts.clear();
      reactions = [];
      recapReply = undefined;
      bubbles = [];
    }
    activeCount = next.stats.activeCount;
    const liveChefs = next.chefs.filter((chef) => !chef.synthetic);
    const cast = next.mode === 'live' || liveChefs.length > 0 ? liveChefs : next.chefs;
    chefs = new Map(cast.map((chef) => [chef.id, chef]));
    approvalWaiting = liveChefs.some((chef) => chef.state === 'requires_action');
    if (mode === 'live') trackErrors(at);

    const recentDishes = new Map<string, Partial<Record<'files' | 'checks', string>>>();
    for (const dish of next.servedDishes) {
      const dishKind = dish.synthetic ? 'synthetic' : mode;
      const dishKey = `${dishKind}:${dish.id}`;
      if (seenDishes.has(dishKey)) continue;
      seenDishes.add(dishKey);
      const chef = chefs.get(dish.chefId);
      // The initial live snapshot contains history that may already have been counted.
      if (mode === 'live' && sawLiveSnapshot && !dish.synthetic) memory.recordDish(dish, at);
      if (newMode || !chef || Boolean(chef.synthetic) !== Boolean(dish.synthetic)) continue;
      const result = evidence(dish);
      const existing = recentDishes.get(chef.id);
      if (!existing || ((!existing.files && !existing.checks) && (result.files || result.checks))) {
        recentDishes.set(chef.id, result);
      }
    }

    const candidates: Candidate[] = [];
    if (mode === 'live') {
      sawLiveSnapshot = true;
      const [lead, reply] = liveChefs;
      const recap = lead && !approvalWaiting ? memory.takeRecap(at) : undefined;
      if (recap) {
        const { doneCount, filesCount } = recap.activity;
        candidates.push({ chef: lead, trigger: 'daily_recap_lead', values: { count: String(doneCount), files: String(filesCount) } });
        if (reply) recapReply = { chefId: reply.id, peer: lead.name, dueAt: at + RECAP_REPLY_DELAY };
      }
    }
    for (const chef of chefs.values()) {
      const previous = previousStates.get(chef.id);
      const transitioned = previous !== undefined && previous !== chef.state;
      if (chef.state === 'requires_action' && previous !== 'requires_action') {
        pendingAlerts.set(chef.id, 'requires_action');
      }
      if (transitioned && chef.state === 'error') {
        pendingAlerts.set(chef.id, 'error');
        reactions.push({ sourceId: chef.id, trigger: 'peer_react_error', dueAt: at + PEER_DELAY });
      }
      if (chef.state === 'working' && (previous === 'idle' || previous === 'done')) {
        candidates.push({ chef, trigger: 'work_start' });
      }
      const result = recentDishes.get(chef.id);
      if ((result || (transitioned && chef.state === 'done')) &&
          at - (completionTimes.get(chef.id) ?? -Infinity) >= COMPLETION_DEBOUNCE) {
        completionTimes.set(chef.id, at);
        candidates.push({ chef, trigger: result?.files || result?.checks ? 'done_evidence' : 'done', values: result });
        reactions.push({ sourceId: chef.id, trigger: 'peer_react_done', dueAt: at + PEER_DELAY, completion: recordCompletion(chef, at) });
      }
    }
    previousStates = new Map(cast.map((chef) => [chef.id, chef.state]));
    return flush(at, lang, candidates);
  }

  return { onSnapshot, tick: (at = now(), lang: Lang = 'ko') => flush(at, lang) };
}
