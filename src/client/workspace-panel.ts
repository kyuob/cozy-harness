import type { ActivityState } from '../shared/types.ts';
import type { WorkspaceDetail, WorkspaceSummary } from '../shared/workspace.ts';

type Language = 'ko' | 'en';
type Text = readonly [ko: string, en: string];
const words: Record<string, Text> = {
  title: ['워크스페이스', 'Workspace'],
  select: ['폴더 선택', 'Select a folder'],
  close: ['워크스페이스 닫기', 'Close workspace'],
  loading: ['워크스페이스 읽는 중…', 'Loading workspaces…'],
  empty: ['감지된 Git 작업 폴더가 없습니다. 에이전트에서 작업을 시작하면 여기에 표시됩니다.', 'No Git workspaces detected. Start an agent session to see it here.'],
  unavailable: ['상태를 가져오지 못했습니다. 곧 다시 시도합니다.', 'Could not load workspace status. Retrying shortly.'],
  agents: ['에이전트', 'Agents'],
  checks: ['설정 체크리스트', 'Configuration checklist'],
  progress: ['진행 상황', 'Progress'],
  stats: ['세션 통계', 'Session statistics'],
  skills: ['스킬', 'Skills'],
  hooks: ['등록된 훅', 'Registered hooks'],
  claims: ['활성 작업', 'Active claims'],
  decisions: ['기록된 결정', 'Recorded decisions'],
  todos: ['할 일 완료', 'Tasks complete'],
  goals: ['목표 완료', 'Goals complete'],
  sessions: ['전체 세션', 'Total sessions'],
  lastActive: ['최근 활동', 'Last activity'],
};
const activity: Record<ActivityState, Text> = {
  idle: ['대기', 'Idle'],
  thinking: ['분석 중', 'Thinking'],
  working: ['작업 중', 'Working'],
  requires_action: ['승인 대기', 'Needs approval'],
  delegating: ['위임 중', 'Delegating'],
  done: ['완료', 'Done'],
  error: ['오류', 'Error'],
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function createWorkspacePanel() {
  const panel = document.querySelector<HTMLElement>('#workspace-panel')!;
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-workspace-toggle]')];
  const title = panel.querySelector<HTMLElement>('#workspace-title')!;
  const select = panel.querySelector<HTMLSelectElement>('#workspace-select')!;
  const selectLabel = panel.querySelector<HTMLElement>('#workspace-select-label')!;
  const closeButton = panel.querySelector<HTMLButtonElement>('#workspace-close')!;
  const status = panel.querySelector<HTMLElement>('#workspace-status')!;
  const content = panel.querySelector<HTMLElement>('#workspace-content')!;

  let open = false;
  let lang: Language = 'ko';
  let selectedPath: string | undefined;
  let projects: WorkspaceSummary[] = [];
  let detail: WorkspaceDetail | undefined;
  let statusKey = 'loading';
  let timer: number | undefined;
  let request: AbortController | undefined;
  let trigger: HTMLButtonElement | undefined;

  const translate = (text: Text) => text[lang === 'ko' ? 0 : 1];
  const t = (key: keyof typeof words) => translate(words[key]!);
  const fmt = (value: number) => value.toLocaleString(lang);

  function addSection(label: string, entries: HTMLElement[]): void {
    if (!entries.length) return;
    const section = node('section');
    section.append(node('h3', label), ...entries);
    content.append(section);
  }

  function metric(label: string, value: string): HTMLElement {
    const row = node('div');
    row.className = 'workspace-metric';
    row.append(node('span', label), node('strong', value));
    return row;
  }

  function progress(label: string, done: number, total: number): HTMLElement {
    const row = node('div');
    row.className = 'workspace-progress';
    const meter = node('progress');
    meter.max = Math.max(total, 1);
    meter.value = done;
    meter.setAttribute('aria-label', label);
    row.append(metric(label, `${fmt(done)} / ${fmt(total)}`), meter);
    return row;
  }

  function renderDetail(): void {
    status.textContent = statusKey ? t(statusKey) : '';
    status.hidden = !statusKey;
    content.replaceChildren();
    if (!detail) return;

    const agents = (detail.agents ?? []).map(({ name, source, model, description }) => {
      const row = node('div');
      row.className = 'workspace-agent';
      row.append(metric(name, model ? `${source} · ${model}` : source));
      if (description) row.append(node('p', description));
      return row;
    });
    addSection(t('agents'), agents);

    const checks = Object.entries(detail.rules ?? {}).map(([name, bytes]) =>
      metric(name, `${fmt(bytes)} B`));
    if (detail.skills) {
      const skills = node('div');
      skills.className = 'workspace-agent';
      skills.append(metric(t('skills'), fmt(detail.skills.length)), node('p', detail.skills.join(' · ')));
      checks.push(skills);
    }
    if (detail.hooks !== undefined) checks.push(metric(t('hooks'), fmt(detail.hooks)));
    if (detail.aiState?.active !== undefined) checks.push(metric(t('claims'), fmt(detail.aiState.active)));
    if (detail.aiState?.decisions !== undefined) checks.push(metric(t('decisions'), fmt(detail.aiState.decisions)));
    addSection(t('checks'), checks);

    const meters = [];
    if (detail.todos) meters.push(progress(t('todos'), detail.todos.done, detail.todos.open + detail.todos.done));
    if (detail.aiState?.goals) meters.push(progress(t('goals'), detail.aiState.goals.done, detail.aiState.goals.total));
    addSection(t('progress'), meters);

    const stats = [metric(t('sessions'), fmt(detail.sessions))];
    for (const state of Object.keys(activity) as ActivityState[]) {
      const count = detail.states[state];
      if (count) stats.push(metric(translate(activity[state]), fmt(count)));
    }
    if (detail.lastActiveAt > 0) stats.push(metric(t('lastActive'), new Date(detail.lastActiveAt).toLocaleTimeString(lang)));
    addSection(t('stats'), stats);
  }

  function renderSelect(): void {
    const options = projects.map((project) => {
      const label = projects.some((other) => other !== project && other.name === project.name) ? project.path : project.name;
      const option = node('option', label);
      option.value = project.path;
      return option;
    });
    if (options.length !== select.options.length ||
        options.some((option, index) => !option.isEqualNode(select.options[index]!))) {
      select.replaceChildren(...options);
    }
    select.disabled = !options.length;
    select.value = selectedPath ?? '';
    select.title = selectedPath ?? '';
    selectLabel.hidden = !options.length;
  }

  function stop(): void {
    window.clearTimeout(timer);
    request?.abort();
    request = undefined;
  }

  async function refresh(): Promise<void> {
    stop();
    if (!open || document.hidden) return;
    const current = new AbortController();
    request = current;
    const timeout = window.setTimeout(() => current.abort(), 6000);
    const options = { signal: current.signal, cache: 'no-store' } as const;
    try {
      const list = await fetch('/api/workspaces', options);
      if (!list.ok) throw new Error('workspace list unavailable');
      projects = await list.json() as WorkspaceSummary[];
      if (current.signal.aborted) return;
      const selected = projects.find(({ path }) => path === selectedPath) ?? projects[0];
      selectedPath = selected?.path;
      renderSelect();
      if (!selected) {
        detail = undefined;
        statusKey = 'empty';
        renderDetail();
        return;
      }
      const response = await fetch(`/api/workspace?id=${selected.id}`, options);
      if (!response.ok) throw new Error('workspace unavailable');
      const next = await response.json() as WorkspaceDetail;
      if (current.signal.aborted) return;
      // IDs are list positions. Never show another folder if activity reordered the list.
      if (next.path !== selectedPath) throw new Error('workspace order changed');
      if (statusKey || JSON.stringify(next) !== JSON.stringify(detail)) {
        detail = next;
        statusKey = '';
        renderDetail();
      }
    } catch {
      if (request === current) {
        if (detail?.path !== selectedPath) detail = undefined;
        statusKey = 'unavailable';
        renderDetail();
      }
    } finally {
      window.clearTimeout(timeout);
      if (request === current) {
        request = undefined;
        if (open && !document.hidden) timer = window.setTimeout(() => void refresh(), 10_000);
      }
    }
  }

  function setOpen(on: boolean, focus = false): void {
    if (open === on) return;
    open = on;
    panel.hidden = !on;
    for (const button of buttons) {
      button.setAttribute('aria-expanded', String(on));
      button.classList.toggle('active', on);
    }
    if (on) {
      void refresh();
      if (focus) closeButton.focus();
    } else {
      stop();
      const returnTo = trigger && trigger.getClientRects().length
        ? trigger : buttons.find((button) => button.getClientRects().length);
      if (focus || panel.contains(document.activeElement)) returnTo?.focus();
    }
  }

  function setLanguage(next: Language): void {
    lang = next;
    title.textContent = t('title');
    select.setAttribute('aria-label', t('select'));
    closeButton.setAttribute('aria-label', t('close'));
    for (const button of buttons) {
      button.title = `${t('title')} (W)`;
      button.setAttribute('aria-label', t('title'));
    }
    renderDetail();
  }

  for (const button of buttons) button.onclick = () => {
    trigger = button;
    setOpen(!open, true);
  };
  closeButton.onclick = () => setOpen(false, true);
  select.onchange = () => {
    selectedPath = select.value;
    detail = undefined;
    statusKey = 'loading';
    renderDetail();
    void refresh();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (open) void refresh();
  });
  setLanguage(lang);
  return { setOpen, setLanguage, isOpen: () => open };
}
