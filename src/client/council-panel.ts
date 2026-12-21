import { serverFetch, streamQuery } from './connection.ts';
import {
  COUNCIL_AGENTS, type CouncilAgent, type CouncilEvent, type CouncilRun, type CouncilStatus,
} from '../shared/types.ts';

export const names = { codex: 'Codex', claude: 'Claude', agy: 'AGY' };
const t = (ko: string, en: string) => document.documentElement.lang === "ko" ? ko : en;
const phases = () => ( { answer: t('1차 · 답변', 'Round 1 · Answers'), feedback: t('2차 · 상호 검토', 'Round 2 · Review'), synthesis: t('✨ 최종 정리', '✨ Summary') });
const states = () => ( { completed: t('회의 완료', 'Meeting finished'), cancelled: t('회의 중지', 'Meeting stopped'), failed: t('회의 실패', 'Meeting failed') });
const get = <T extends HTMLElement = HTMLElement>(key: string) => document.getElementById('council-' + key) as T;

export function createCouncilPanel(onRun: (run: CouncilRun | null) => void, onOpen: () => void) {
  const windowsApp = document.body.classList.contains('windows-app');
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
    action.textContent = pending ? (running ? t('중지 중…', 'Stopping…') : t('시작 중…', 'Starting…')) : (running ? t('⏹ 회의 중지', '⏹ Stop') : t('회의 시작', 'Start meeting'));
    action.classList.toggle('is-running', running);
    action.disabled = pending || (!running && (!connected || !prompt.value.trim() || !selected().length));
  }

  function configure() {
    for (const { id, input, badge } of checks) {
      const tool = agents.find(a => a.id === id);
      input.disabled = !demo.checked && !tool?.available;
      const simulated = windowsApp && demo.checked;
      badge.textContent = simulated ? t('예시', 'Demo') : tool?.available ? tool.cli === 'gemini' ? 'Gemini' : t('설치됨', 'Available') : t('미설치', 'Missing');
      badge.classList.toggle('available', !simulated && !!tool?.available);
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
    get('hint').textContent = demo.checked ? t('예시 대화 · 토큰 사용 없음', 'Demo · No tokens used') : t('로컬 CLI로 실행 · 사용량 차감 가능', 'Local tools · Provider usage may apply');
    controls();
  }

  let latest: CouncilRun | null = null;
  function render(run: CouncilRun | null) {
    latest = run;
    running = run?.state === 'running';
    controls();
    results.replaceChildren();
    if (!run) {
      progress.textContent = windowsApp ? t('Ctrl + Enter로 시작', 'Ctrl + Enter to start') : t('⌘ + Enter로 시작', '⌘ + Enter to start');
      return;
    }
    const current = run.speeches.at(-1);
    progress.classList.toggle('is-running', run.state === 'running');
    progress.textContent = run.state === 'running' ? '⏳ ' + phases()[current?.phase ?? 'answer'] + t(' 진행 중…', ' in progress…')
      : run.error ?? states()[run.state];
    const question = document.createElement('strong');
    question.textContent = (run.demo ? t('데모 · ', 'Demo · ') : '') + run.prompt;
    results.append(question);
    if (run.workspaceName && run.contextFiles) {
      const badge = document.createElement('small');
      badge.className = 'council-evidence';
      badge.textContent = `📁 ${run.workspaceName} · ${t("참고 파일", "Files")} ${run.contextFiles.length}`
        + (run.requestedFiles?.length ? ` + ${t("추가", "More")} ${run.requestedFiles.length}` : '');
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
        pill.textContent = `${names[id]} ${done ? t('✅ 완료', '✅ Done') : '⏳ ' + (activePhase === 'feedback' ? t('검토 중…', 'Reviewing…') : activePhase === 'synthesis' ? t('정리 중…', 'Summarizing…') : t('생각 중…', 'Thinking…'))}`;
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
      title.textContent = phases()[phase];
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
        const res = await serverFetch('/api/council/pick-workspace', { method: 'POST' });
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
        progress.textContent = t('폴더 선택에 실패했어요.', 'Could not choose a folder.');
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
  async function confirmSend(request: { prompt: string; agents: CouncilAgent[]; moderator: string }) {
    const response = await serverFetch('/api/council/preview', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(request)
    });
    if (!response.ok) throw new Error('Preview unavailable');
    const { ticket, context, calls, files, bytes } = await response.json();
    const dialog = document.createElement('dialog');
    dialog.className = 'send-review';
    const title = document.createElement('h2');
    title.textContent = t('외부 AI에 보낼 내용', 'Review before sending');
    const summary = document.createElement('strong');
    summary.textContent = request.agents.map(id => names[id]).join(' · ') + t('  /  최대 ', '  /  Up to ') + calls + t('회 호출',' calls');
    const notice = document.createElement('p');
    notice.textContent = t('선택한 서비스로 질문과 아래 자료를 보냅니다. 답변 원문은 참여 도구 간에 공유되며 사용량이 차감될 수 있습니다. 민감한 내용이 있다면 취소하세요.',
      'The selected services receive your question and the material below. Participants share answers. Usage may be billed. Cancel if you see sensitive content.');
    const content = document.createElement('pre');
    const detail = document.createElement('small');
    detail.textContent = t('회의 진행 지시문이 추가됩니다. 자료 크기 ', 'Meeting instructions will be added. Attachment size ') +
      bytes + ' B · ' + files.join(', ');
    content.textContent = request.prompt + '\n\n' + (context || t('프로젝트 자료 없음', 'No project material'));
    const cancel = document.createElement('button');
    cancel.textContent = t('취소','Cancel');
    cancel.onclick = () => dialog.close();
    const send = document.createElement('button');
    send.textContent = t('확인하고 전송','Confirm and send');
    send.onclick = () => dialog.close('send');
    dialog.append(title, summary, notice, detail, content, cancel, send);
    document.body.append(dialog);
    const expire = setTimeout(() => {
      send.disabled = true;
      send.textContent = t('시간 만료 · 다시 확인하세요','Expired · Review again');
    }, 119000);
    try {
      dialog.showModal();
      await new Promise<void>(resolve => { dialog.onclose = () => resolve(); });
      return dialog.returnValue === 'send' ? {ticket} : null;
    } finally { clearTimeout(expire); dialog.remove(); }
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (action.disabled) return;
    pending = true;
    progress.classList.add('is-running');
    progress.textContent = running ? t('⏳ 회의를 중지하는 중…', '⏳ Stopping…') : t('⏳ 회의를 시작하는 중…', '⏳ Starting…');
    controls();
    try {
      const stop = running;
      const request = {
        workspacePath: demo.checked ? undefined : workspace.value || undefined,
        language: document.documentElement.lang, prompt: prompt.value, agents: selected(), mode: mode.value, moderator: moderator.value, demo: demo.checked,
      };
      const body = stop ? {} : request.demo ? request : await confirmSend(request);
      if (!body) { progress.textContent = t('전송 취소','Sending cancelled'); return; }
      const response = await serverFetch('/api/council/' + (stop ? 'cancel' : 'run'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await response.json();
      if (response.status === 403) progress.textContent = t('보낼 내용을 다시 확인하세요.', 'Please review the request again.');
      else if (!response.ok) progress.textContent = t('회의 설정을 확인하고 다시 시도하세요.', 'Check the meeting settings and try again.');
    } catch (error) {
      if (error instanceof Error && error.message === 'Preview unavailable') {
        progress.textContent = t('자료를 준비하지 못했습니다. 폴더와 도구를 확인하세요.', 'Could not preview. Check the folder and tools.');
        return;
      }
      progress.textContent = t('연결을 확인하세요.', 'Check the connection.');
    } finally {
      pending = false;
      controls();
    }
  };

  const stream = new EventSource('/api/council/events' + streamQuery);
  stream.addEventListener('status', event => {
    const status: CouncilStatus = JSON.parse(event.data);
    if (!agents.length) {
      demo.checked = true;
      for (const { input, id } of checks) {
        input.checked = demo.checked || !!status.agents.find(a => a.id === id)?.available;
      }
    }
    const previous = workspace.value;
    workspace.replaceChildren(new Option(t('없음 (일반 질문)', 'None (general question)'), ''), ...status.workspaces.map(({ name, path }) => {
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
    progress.textContent = t('다시 연결 중…', 'Reconnecting…');
    controls();
    onRun(null);
  };
  function translate() {
    toggle.textContent = t('💬 회의', '💬 Council');
    get('title').textContent = t('💬 에이전트 회의','💬 Agent council');
    get('close').setAttribute('aria-label',t('회의 닫기','Close council'));
    mode.setAttribute('aria-label',t('회의 방식','Mode'));
    mode.options[0]!.text = t('빠르게','Quick');
    mode.options[1]!.text = t('토론','Debate');
    demo.parentElement!.lastChild!.textContent = t(' 데모',' Demo');
    moderator.parentElement!.firstChild!.textContent = t('사회자 ','Moderator ');
    workspace.parentElement!.firstChild!.textContent = t('워크스페이스 ','Workspace ');
    if (workspace.options[0]) workspace.options[0].text = t('없음 (일반 질문)','None (general question)');
    pickWorkspace.textContent = t('+ 폴더','+ Folder');
    prompt.placeholder = t('함께 논의할 질문을 적어 주세요…','What should the team discuss?');
    prompt.setAttribute('aria-label',t('회의 질문','Meeting question'));
    if (connected) { configure(); render(latest); }
    else { controls(); progress.textContent = t('연결 중…','Connecting…'); }
  }
  return { setOpen, translate, isOpen: () => !panel.hidden };
}
