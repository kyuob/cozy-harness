import {
  COUNCIL_AGENTS, type CouncilAgent, type CouncilEvent, type CouncilRun, type CouncilStatus,
} from '../shared/types.ts';

export const names = { codex: 'Codex', claude: 'Claude', agy: 'AGY' };
const phases = { answer: '1차 · 답변', feedback: '2차 · 상호 검토', synthesis: '✨ 최종 정리' };
const states = { completed: '회의 완료', cancelled: '회의 중지', failed: '회의 실패' };
const get = <T extends HTMLElement = HTMLElement>(key: string) => document.getElementById('council-' + key) as T;

export function createCouncilPanel(onRun: (run: CouncilRun | null) => void, onOpen: () => void) {
  const toggle = document.getElementById('btn-council')!;
  const panel = get('panel');
  const form = get<HTMLFormElement>('form');
  const options = get<HTMLFieldSetElement>('options');
  const demo = get<HTMLInputElement>('demo');
  const moderator = get<HTMLSelectElement>('moderator');
  const workspace = get<HTMLSelectElement>('workspace');
  const pickWorkspace = get<HTMLButtonElement>('pick-workspace');
  const mode = get<HTMLSelectElement>('mode');
  const prompt = get<HTMLTextAreaElement>('prompt');
  const action = get<HTMLButtonElement>('action');
  const progress = get('progress');
  const results = get('results');
  let agents: CouncilStatus['agents'] = [];
  let running = false;
  let pending = false;
  let connected = false;
  const checks = COUNCIL_AGENTS.map(id => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    const badge = document.createElement('small');
    label.append(input, names[id], badge);
    get('agents').append(label);
    return { id, input, badge };
  });
  const selected = () => checks.filter(c => c.input.checked && !c.input.disabled).map(c => c.id);

  function controls() {
    options.disabled = running || pending || !connected;
    action.textContent = pending ? (running ? '중지 중…' : '시작 중…') : (running ? '⏹ 회의 중지' : '회의 시작');
    action.classList.toggle('is-running', running);
    action.disabled = pending || (!running && (!connected || !prompt.value.trim() || !selected().length));
  }

  function configure() {
    for (const { id, input, badge } of checks) {
      const tool = agents.find(a => a.id === id);
      input.disabled = !demo.checked && !tool?.available;
      badge.textContent = tool?.available ? tool.cli === 'gemini' ? 'Gemini' : '설치됨' : '미설치';
      badge.classList.toggle('available', !!tool?.available);
    }
    const previous = moderator.value;
    moderator.replaceChildren(...selected().map(id => {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = names[id];
      option.selected = id === previous;
      return option;
    }));
    workspace.disabled = demo.checked;
    if (pickWorkspace) pickWorkspace.disabled = demo.checked || running || pending;
    get('hint').textContent = demo.checked ? '예시 대화 · 토큰 사용 없음' : '로컬 CLI로 실행 · 사용량 차감 가능';
    controls();
  }

  function render(run: CouncilRun | null) {
    running = run?.state === 'running';
    controls();
    results.replaceChildren();
    if (!run) {
      progress.textContent = '⌘ + Enter로 시작';
      return;
    }
    const current = run.speeches.at(-1);
    progress.classList.toggle('is-running', run.state === 'running');
    progress.textContent = run.state === 'running' ? '⏳ ' + phases[current?.phase ?? 'answer'] + ' 진행 중…'
      : run.error ?? states[run.state];
    const question = document.createElement('strong');
    question.textContent = (run.demo ? '데모 · ' : '') + run.prompt;
    results.append(question);
    if (run.workspaceName && run.contextFiles) {
      const badge = document.createElement('small');
      badge.className = 'council-evidence';
      badge.textContent = `📁 ${run.workspaceName} · 근거 ${run.contextFiles.length}개`
        + (run.requestedFiles?.length ? ` + 2차 보강 ${run.requestedFiles.length}개` : '');
      results.append(badge);
    }
    if (run.state === 'running') {
      const live = document.createElement('section');
      live.className = 'council-live';
      const activePhase = current?.phase ?? 'answer';
      const activeAgents = activePhase === 'synthesis' ? [run.moderator] : run.agents;
      for (const id of activeAgents) {
        const done = run.speeches.some(s => s.phase === activePhase && s.agent === id && !s.thinking);
        const pill = document.createElement('span');
        pill.className = 'council-live-pill' + (done ? ' done' : '');
        pill.textContent = `${names[id]} ${done ? '✅ 완료' : '⏳ ' + (activePhase === 'feedback' ? '검토 중…' : activePhase === 'synthesis' ? '정리 중…' : '생각 중…')}`;
        live.append(pill);
      }
      results.append(live);
    }
    for (const phase of ['answer', 'feedback', 'synthesis'] as const) {
      const speeches = run.speeches.filter(s => s.phase === phase && !s.thinking);
      if (!speeches.length) continue;
      const card = document.createElement('section');
      card.className = phase;
      const title = document.createElement('h3');
      title.textContent = phases[phase];
      card.append(title);
      for (const speech of speeches) {
        const row = document.createElement('p');
        const name = document.createElement('b');
        name.textContent = names[speech.agent] + ' · ';
        row.append(name, speech.text);
        card.append(row);
      }
      results.append(card);
      if (phase === 'synthesis' && !panel.hidden) card.scrollIntoView({ block: 'nearest' });
    }
  }

  function setOpen(open: boolean) {
    if (open) onOpen();
    panel.hidden = !open;
    document.body.classList.toggle('council-open', open);
    toggle.classList.toggle('active', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open && !running) prompt.focus();
  }
  toggle.onclick = () => setOpen(panel.hidden);
  get('close').onclick = () => setOpen(false);
  if (pickWorkspace) {
    pickWorkspace.onclick = async () => {
      if (running || pending) return;
      pickWorkspace.disabled = true;
      try {
        const res = await fetch('/api/council/pick-workspace', { method: 'POST' });
        const data = await res.json();
        if (res.ok && data.workspace?.path) {
          const { name, path } = data.workspace as { name: string; path: string };
          if (!Array.from(workspace.options).some(o => o.value === path)) {
            const opt = new Option(name, path, false, true);
            opt.title = path;
            workspace.append(opt);
          }
          workspace.value = path;
        } else if (data.error) {
          progress.textContent = data.error;
        }
      } catch {
        progress.textContent = '폴더 선택에 실패했어요.';
      } finally {
        configure();
      }
    };
  }
  demo.onchange = () => {
    for (const { id, input } of checks) {
      if (!agents.find(a => a.id === id)?.available) input.checked = demo.checked;
    }
  };
  options.onchange = configure;
  prompt.oninput = controls;
  form.onkeydown = event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing && !event.repeat) {
      event.preventDefault();
      if (!action.disabled) form.requestSubmit();
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (action.disabled) return;
    pending = true;
    progress.classList.add('is-running');
    progress.textContent = running ? '⏳ 회의를 중지하는 중…' : '⏳ 회의를 시작하는 중…';
    controls();
    try {
      const response = await fetch('/api/council/' + (running ? 'cancel' : 'run'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(running ? {} : {
          workspacePath: demo.checked ? undefined : workspace.value || undefined,
          prompt: prompt.value, agents: selected(), mode: mode.value, moderator: moderator.value, demo: demo.checked,
        }),
      });
      const data = await response.json();
      if (!response.ok) progress.textContent = data.error;
    } catch {
      progress.textContent = '연결을 확인하세요.';
    } finally {
      pending = false;
      controls();
    }
  };

  const stream = new EventSource('/api/council/events');
  stream.addEventListener('status', event => {
    const status: CouncilStatus = JSON.parse(event.data);
    if (!agents.length) {
      demo.checked = !status.agents.some(a => a.available);
      for (const { input, id } of checks) {
        input.checked = demo.checked || !!status.agents.find(a => a.id === id)?.available;
      }
    }
    const previous = agents.length ? workspace.value : status.workspaces[0]?.path;
    workspace.replaceChildren(new Option('없음 (일반 질문)', ''), ...status.workspaces.map(({ name, path }) => {
      const option = new Option(name, path, false, path === previous);
      option.title = path;
      return option;
    }));
    connected = true;
    agents = status.agents;
    configure();
    render(status.activeRun ?? status.lastRun);
    onRun(status.activeRun);
  });
  stream.addEventListener('council', event => {
    const { run }: CouncilEvent = JSON.parse(event.data);
    render(run);
    onRun(run);
  });
  stream.onerror = () => {
    connected = false;
    progress.textContent = '다시 연결 중…';
    controls();
    onRun(null);
  };
  return { setOpen, isOpen: () => !panel.hidden };
}
