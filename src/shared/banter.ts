import dialogue from './banter-lines.json';
import type { ActivityState, AgentChefSlot, AgentProvider, HarnessMode, KitchenSnapshot, ServedDish } from './types.ts';

type Lang = 'ko' | 'en';
type Trigger = keyof typeof dialogue;
type PeerTrigger = 'peer_react_done' | 'peer_react_error';
type AlertTrigger = 'requires_action' | 'error';
type Placeholder = 'name' | 'provider' | 'tool' | 'peer' | 'files' | 'checks';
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
  peer_react_error: 1,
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
    const line = template.replace(/\{(name|provider|tool|peer|files|checks)\}/g, (_, key: Placeholder) => {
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
}

export function createBanterEngine({ now = Date.now, random = Math.random } = {}) {
  let mode: HarnessMode | undefined;
  let activeCount = 0;
  let approvalWaiting = false;
  let chefs = new Map<string, AgentChefSlot>();
  let previousStates = new Map<string, ActivityState>();
  const seenDishes = new Set<string>();
  const completionTimes = new Map<string, number>();
  const longThinkSpoken = new Map<string, number>();
  const pendingAlerts = new Map<string, AlertTrigger>();
  let reactions: PeerReaction[] = [];
  const lastChefSpeech = new Map<string, number>();
  let lastSpeech = -Infinity;
  let bubbles: BanterBubble[] = [];

  function speak({ chef, trigger, values }: Candidate, at: number, lang: Lang): boolean {
    if (!mode || (approvalWaiting && trigger !== 'requires_action')) return false;
    const cooldown = COOLDOWN[mode];
    const factor = activeCount >= 4 ? 1.6 : 1;
    if (at - lastSpeech < cooldown.global * factor ||
        at - (lastChefSpeech.get(chef.id) ?? -Infinity) < cooldown.chef * factor) return false;

    if (bubbles.length >= 2) {
      // Prefer evicting the oldest bubble among those with the lowest priority.
      const weakest = bubbles.reduce((a, b) => PRIORITY[a.trigger] <= PRIORITY[b.trigger] ? a : b);
      if (PRIORITY[weakest.trigger] >= PRIORITY[trigger]) return false;
      bubbles = bubbles.filter((bubble) => bubble !== weakest);
    }

    bubbles.push({
      chefId: chef.id,
      trigger,
      text: selectLine(trigger, chef, lang, random, values ?? {}),
      expiresAt: at + (trigger === 'requires_action' ? 7_500 : 5_200),
    });
    lastSpeech = at;
    lastChefSpeech.set(chef.id, at);
    return true;
  }

  function flush(at: number, lang: Lang, candidates: Candidate[] = []): readonly BanterBubble[] {
    bubbles = bubbles.filter((bubble) => {
      const chef = chefs.get(bubble.chefId);
      return chef && bubble.expiresAt > at &&
        (!approvalWaiting || bubble.trigger === 'requires_action') &&
        (bubble.trigger !== 'requires_action' || chef.state === 'requires_action');
    });

    for (const [id, trigger] of pendingAlerts) {
      const chef = chefs.get(id);
      if (chef?.state === trigger) candidates.push({ chef, trigger });
      else pendingAlerts.delete(id);
    }
    const workStarts = candidates.filter(({ trigger }) => trigger === 'work_start');
    for (const candidate of candidates.filter(({ trigger }) => trigger !== 'work_start')
      .sort((a, b) => PRIORITY[b.trigger] - PRIORITY[a.trigger])) {
      if (speak(candidate, at, lang) && (candidate.trigger === 'requires_action' || candidate.trigger === 'error')) {
        pendingAlerts.delete(candidate.chef.id);
      }
    }

    reactions = approvalWaiting ? [] : reactions.filter((reaction) => {
      const source = chefs.get(reaction.sourceId);
      if (!source || at >= reaction.dueAt + PEER_WINDOW) return false;
      if (at < reaction.dueAt) return true;
      for (const peer of chefs.values()) {
        if (peer.id === source.id || peer.state === 'requires_action' || peer.state === 'error') continue;
        if (mode !== 'demo' && (!source.cwd || source.cwd !== peer.cwd)) continue;
        if (speak({ chef: peer, trigger: reaction.trigger, values: { peer: source.name } }, at, lang)) return false;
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
      bubbles = [];
    }
    activeCount = next.stats.activeCount;
    const liveChefs = next.chefs.filter((chef) => !chef.synthetic);
    const cast = next.mode === 'live' || liveChefs.length > 0 ? liveChefs : next.chefs;
    chefs = new Map(cast.map((chef) => [chef.id, chef]));
    approvalWaiting = liveChefs.some((chef) => chef.state === 'requires_action');

    const recentDishes = new Map<string, Partial<Record<'files' | 'checks', string>>>();
    for (const dish of next.servedDishes) {
      if (seenDishes.has(dish.id)) continue;
      seenDishes.add(dish.id);
      const chef = chefs.get(dish.chefId);
      if (newMode || !chef || Boolean(chef.synthetic) !== Boolean(dish.synthetic)) continue;
      const result = evidence(dish);
      const existing = recentDishes.get(chef.id);
      if (!existing || ((!existing.files && !existing.checks) && (result.files || result.checks))) {
        recentDishes.set(chef.id, result);
      }
    }

    const candidates: Candidate[] = [];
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
        reactions.push({ sourceId: chef.id, trigger: 'peer_react_done', dueAt: at + PEER_DELAY });
      }
    }
    previousStates = new Map(cast.map((chef) => [chef.id, chef.state]));
    return flush(at, lang, candidates);
  }

  return { onSnapshot, tick: (at = now(), lang: Lang = 'ko') => flush(at, lang) };
}
