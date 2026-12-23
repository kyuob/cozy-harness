import { connected } from './connections.ts';
import { closeSync, existsSync, realpathSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { AgentProvider, CuisineStationId, HarnessHookEvent } from '../shared/types.ts';
import type { KitchenHarnessState } from './fsm.ts';

interface WatchedFile {
  path: string;
  provider: AgentProvider;
  sessionId: string;
  offset: number;
  partial: string;
  decoder: StringDecoder;
  lastSeenAt: number;
}

const RECENCY_WINDOW_MS = 10 * 60 * 1000;

const desktopHome = process.env.COZY_WINDOWS_DESKTOP === '1' && process.env.COZY_WINDOWS_HOME
  ? realpathSync(process.env.COZY_WINDOWS_HOME) : undefined;
const linuxDesktop = process.platform === 'linux' && process.env.COZY_LINUX_DESKTOP === '1';

// Selected histories must stay under their expected path even through a junction.
function historyLocation(path: string) {
  if (!desktopHome && !linuxDesktop) return true;
  try {
    const canonical = realpathSync(path);
    return canonical === path || (process.platform === 'win32' && canonical.toLowerCase() === path.toLowerCase());
  } catch { return false; }
}

function safeReaddir(dir: string): string[] {
  if (!historyLocation(dir)) return [];
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function safeStat(filePath: string) {
  try {
    return historyLocation(filePath) ? statSync(filePath) : null;
  } catch {
    return null;
  }
}

/**
 * Discovers recent local AI coding agent JSONL transcripts across
 * Claude Code, Codex CLI, and Antigravity CLI.
 */
export function discoverRecentTranscripts(now = Date.now()): Array<{ path: string; provider: AgentProvider; sessionId: string; mtimeMs: number; size: number }> {
  const home = desktopHome || homedir();
  const found: Array<{ path: string; provider: AgentProvider; sessionId: string; mtimeMs: number; size: number }> = [];

  // 1. Antigravity CLI (~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl)
  //    and Orca-managed Antigravity sessions (~/Library/Application Support/orca/agy-sessions/<hash>/brain/<id>/...)
  if (connected('agy')) {
    const agyBrains: string[] = [join(home, '.gemini', 'antigravity-cli', 'brain')];
    for (const orcaSessions of [
      desktopHome ? join(home, 'AppData', 'Roaming', 'orca', 'agy-sessions') :
        join(home, 'Library', 'Application Support', 'orca', 'agy-sessions'),
      join(home, '.config', 'orca', 'agy-sessions'),
    ]) {
      if (!existsSync(orcaSessions)) continue;
      for (const sessionDir of safeReaddir(orcaSessions)) {
        agyBrains.push(join(orcaSessions, sessionDir, 'brain'));
      }
    }
    const seenAgy = new Set<string>();
    for (const agyBrain of agyBrains) {
      if (!existsSync(agyBrain)) continue;
      for (const convId of safeReaddir(agyBrain)) {
        const logPath = join(agyBrain, convId, '.system_generated', 'logs', 'transcript.jsonl');
        if (seenAgy.has(logPath)) continue;
        const st = safeStat(logPath);
        if (st && st.isFile() && now - st.mtimeMs <= RECENCY_WINDOW_MS) {
          seenAgy.add(logPath);
          found.push({ path: logPath, provider: 'antigravity', sessionId: `agy:${convId.slice(0, 8)}`, mtimeMs: st.mtimeMs, size: st.size });
        }
      }
    }

  }
  // 2. Claude Code (~/.claude/projects/<project>/<session>.jsonl)
  const claudeDir = join(home, '.claude', 'projects');
  if (connected("claude") && existsSync(claudeDir)) {
    for (const proj of safeReaddir(claudeDir)) {
      const projDir = join(claudeDir, proj);
      for (const file of safeReaddir(projDir)) {
        if (!file.endsWith('.jsonl')) continue;
        const full = join(projDir, file);
        const st = safeStat(full);
        if (st && st.isFile() && now - st.mtimeMs <= RECENCY_WINDOW_MS) {
          found.push({ path: full, provider: 'claude', sessionId: `claude:${basename(file, '.jsonl').slice(0, 8)}`, mtimeMs: st.mtimeMs, size: st.size });
        }
      }
    }
  }

  // 3. Codex CLI (~/.codex/sessions/YYYY/MM/DD/*.jsonl)
  // Do NOT prune parent directories by mtime (year/month folder mtime only updates when a new subfolder is added).
  const codexDir = join(home, '.codex', 'sessions');
  if (connected("codex") && existsSync(codexDir)) {
    const stack: Array<{ dir: string; depth: number }> = [{ dir: codexDir, depth: 0 }];
    while (stack.length) {
      const { dir, depth } = stack.pop()!;
      for (const entry of safeReaddir(dir)) {
        const full = join(dir, entry);
        const st = safeStat(full);
        if (!st) continue;
        if (st.isDirectory() && depth < 4) {
          stack.push({ dir: full, depth: depth + 1 });
        } else if (st.isFile() && entry.endsWith('.jsonl') && now - st.mtimeMs <= RECENCY_WINDOW_MS) {
          found.push({ path: full, provider: 'codex', sessionId: `codex:${basename(entry, '.jsonl').slice(-8)}`, mtimeMs: st.mtimeMs, size: st.size });
        }
      }
    }
  }

  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 8);
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function extractToolName(rec: Record<string, unknown>): string | undefined {
  if (typeof rec.tool_name === 'string' && rec.tool_name) return rec.tool_name;
  if (typeof rec.toolName === 'string' && rec.toolName) return rec.toolName;
  if (typeof rec.name === 'string' && rec.name) return rec.name;
  return undefined;
}

export function decodeTranscriptLine(line: string, provider: AgentProvider, sessionId: string): HarnessHookEvent | null {
  if (!line.trim()) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }

  if (!asRecord(obj)) return null;
  const event = decodeEvent(obj, provider, sessionId);
  if (!event) return null;
  const payload = asRecord(obj.payload);
  const msg = asRecord(obj.message) ?? payload ?? obj;
  const role = msg.role ?? obj.type;
  const kind = msg.type;
  // Only extract visible messages; tool output and reasoning can contain private data.
  const content = msg.content;
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.map(asRecord).filter(b => b && ['text', 'input_text', 'output_text'].includes(String(b.type)))
      .map(b => b!.text).filter(t => typeof t === 'string').join(' ') : '';
  if (kind === 'user_message' && typeof msg.message === 'string') event.detail = { request: msg.message };
  else if ((kind === 'task_complete' || kind === 'turn_complete') && typeof msg.last_agent_message === 'string')
    event.detail = { report: msg.last_agent_message };
  else if (role === 'user' && text && event.kind === 'turn_start' && !obj.isMeta && !text.trimStart().startsWith('<environment_context>'))
    event.detail = { request: text };
  else if ((role === 'assistant' || role === 'model' || kind === 'agent_message') && msg.channel !== 'analysis') {
    const visible = text || (kind === 'agent_message' && typeof msg.message === 'string' ? msg.message : '');
    if (visible) event.detail = msg.phase === 'final_answer' || msg.channel === 'final' || event.kind === 'turn_end'
      ? { report: visible } : { activity: visible };
  }
  return event;
}

function decodeEvent(obj: Record<string, unknown>, provider: AgentProvider, sessionId: string): HarnessHookEvent | null {
  // 1. Unwrap Codex CLI nested envelopes (`session_meta` / `response_item` / `event_msg` with `payload`).
  const topType = String(obj.type ?? '').toLowerCase();
  const payload = asRecord(obj.payload);
  const lineCwd = (typeof obj.cwd === 'string' && obj.cwd) || (payload && typeof payload.cwd === 'string' && payload.cwd) || undefined;
  if (payload && topType === 'session_meta' && lineCwd) {
    return { sessionId, provider, kind: 'session_start', cwd: lineCwd, summary: 'Stepped into the station' };
  }
  if (payload && (topType === 'response_item' || topType === 'event_msg')) {
    const pType = String(payload.type ?? '').toLowerCase();
    const pTool = extractToolName(payload);
    if (pType.includes('approval') || pType.includes('permission') || pType.includes('request_user_input')) {
      return { sessionId, provider, kind: 'requires_action', toolName: pTool, summary: 'Waiting for human approval' };
    }
    if (pType.includes('error') || payload.is_error === true) {
      return { sessionId, provider, kind: 'error', toolName: pTool, summary: 'Hit an error — recovering' };
    }
    if (pType === 'function_call' || pType === 'custom_tool_call' || pType.includes('tool_use')) {
      return { sessionId, provider, kind: 'tool_start', toolName: pTool ?? 'tool', summary: `Running ${pTool ?? 'tool'}` };
    }
    if (pType === 'function_call_output' || pType === 'custom_tool_call_output' || pType.includes('tool_result')) {
      return { sessionId, provider, kind: 'tool_end', summary: 'Inspecting tool result' };
    }
    if (pType === 'task_complete' || pType === 'turn_complete') {
      return { sessionId, provider, kind: 'turn_end', summary: 'Order up! Served on the buffet ✨' };
    }
    if (pType === 'user_message' || pType === 'agent_message') return { sessionId, provider, kind: 'turn_start' };
    if (pType === 'agent_reasoning' || pType === 'task_started' || pType === 'message') {
      return { sessionId, provider, kind: 'turn_start', summary: 'Planning next step…' };
    }
  }

  // 2. Inspect Claude Code nested `message.content` block arrays & `stop_reason`.
  const message = asRecord(obj.message);
  if (message) {
    if (Array.isArray(message.content)) {
      for (let i = message.content.length - 1; i >= 0; i--) {
        const block = asRecord(message.content[i]);
        if (!block) continue;
        const bType = String(block.type ?? '').toLowerCase();
        if (bType === 'tool_use') {
          const bTool = extractToolName(block) ?? 'tool';
          return { sessionId, provider, kind: 'tool_start', toolName: bTool, summary: `Running ${bTool}` };
        }
        if (bType === 'tool_result') {
          if (block.is_error === true) {
            return { sessionId, provider, kind: 'error', summary: 'Hit an error — recovering' };
          }
          return { sessionId, provider, kind: 'tool_end', summary: 'Inspecting tool result' };
        }
      }
    }
    if (message.stop_reason === 'end_turn') {
      return { sessionId, provider, kind: 'turn_end', summary: 'Order up! Served on the buffet ✨' };
    }
  }

  // 3. Flat / Antigravity / generic JSONL transcript lines.
  const rawType = String(obj.type ?? obj.kind ?? obj.role ?? '').toLowerCase();
  const toolName = extractToolName(obj);

  if (rawType.includes('permission') || rawType.includes('approval') || rawType.includes('question')) {
    return { sessionId, provider, kind: 'requires_action', toolName, summary: 'Waiting for human approval' };
  }
  if (rawType.includes('error') || obj.is_error === true) {
    return { sessionId, provider, kind: 'error', toolName, summary: 'Hit an error — recovering' };
  }
  // Check tool_result / function_response / function_call_output BEFORE generic `call`!
  if (rawType.includes('tool_result') || rawType.includes('function_response') || rawType.includes('call_output')) {
    return { sessionId, provider, kind: 'tool_end', summary: 'Inspecting tool result' };
  }
  if (
    rawType.includes('tool_use') ||
    rawType.includes('function_call') ||
    rawType.includes('tool_call') ||
    typeof obj.tool_name === 'string' ||
    typeof obj.toolName === 'string'
  ) {
    return { sessionId, provider, kind: 'tool_start', toolName: toolName ?? 'tool', summary: `Running ${toolName ?? 'tool'}` };
  }
  if (rawType.includes('assistant') || rawType.includes('model') || rawType.includes('planner')) {
    return { sessionId, provider, kind: 'turn_start', ...(lineCwd ? { cwd: lineCwd } : {}), summary: 'Planning next step…' };
  }
  if (rawType.includes('user')) {
    return { sessionId, provider, kind: 'turn_start', ...(lineCwd ? { cwd: lineCwd } : {}), summary: 'New order received!' };
  }
  return null;
}

// On attachment the user's request can precede megabytes of tool output.
function previousRequest(entry: WatchedFile, end: number): string | undefined {
  const floor = Math.max(0, end - 32 * 1024 * 1024);
  let fd: number | undefined;
  try {
    fd = openSync(entry.path, 'r');
    const block = Buffer.allocUnsafe(256 * 1024);
    let suffix = Buffer.alloc(0);
    while (end > floor) {
      const size = Math.min(block.length, end - floor);
      end -= size;
      const count = readSync(fd, block, 0, size, end);
      const bytes = Buffer.concat([block.subarray(0, count), suffix]);
      let limit = bytes.length;
      while (limit > 0) {
        const newline = bytes.lastIndexOf(10, limit - 1);
        if (newline < 0 && end > 0) break;
        const line = bytes.subarray(newline + 1, limit).toString('utf8');
        if (line.includes('"user') && line.length < 256 * 1024) {
          const request = decodeTranscriptLine(line, entry.provider, entry.sessionId)?.detail?.request;
          if (request) return request;
        }
        limit = newline;
      }
      suffix = Buffer.from(bytes.subarray(0, Math.max(0, Math.min(limit, block.length))));
    }
  } catch { /* The provider may rotate a transcript while it is being read. */ }
  finally { if (fd !== undefined) closeSync(fd); }
}

export class LocalSessionWatcher {
  private readonly watched = new Map<string, WatchedFile>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly state: KitchenHarnessState, private readonly onChange: () => void) {}

  start(): void {
    this.poll();
    this.timer = setInterval(() => this.poll(), 1800);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private readRange(filePath: string, offset: number, decoder: StringDecoder, maxBytes = 65_536): { chunk: string; nextOffset: number } | null {
    let fd: number | null = null;
    try {
      const st = safeStat(filePath);
      if (!st) return null;
      const start = st.size < offset ? 0 : offset;
      const toRead = Math.min(st.size - start, maxBytes);
      if (toRead <= 0) return { chunk: '', nextOffset: start };
      fd = openSync(filePath, 'r');
      const buf = Buffer.allocUnsafe(toRead);
      const bytesRead = readSync(fd, buf, 0, toRead, start);
      return { chunk: decoder.write(buf.subarray(0, bytesRead)), nextOffset: start + bytesRead };
    } catch {
      return null;
    } finally {
      if (fd !== null) {
        try { closeSync(fd); } catch {}
      }
    }
  }

  private poll(): void {
    const now = Date.now();
    let changed = false;
    const transcripts = discoverRecentTranscripts(now);
    for (const item of transcripts) {
      let entry = this.watched.get(item.path);
      const isInitialAttach = !entry;
      if (!entry) {
        entry = {
          path: item.path,
          provider: item.provider,
          sessionId: item.sessionId,
          offset: Math.max(0, item.size - 65_536),
          partial: '',
          decoder: new StringDecoder('utf8'),
          lastSeenAt: now,
        };
        this.watched.set(item.path, entry);
      }
      entry.lastSeenAt = now;
      if (item.size < entry.offset) {
        entry.offset = 0;
        entry.partial = '';
        entry.decoder = new StringDecoder('utf8');
      }
      if (item.size === entry.offset) continue;

      const initialOffset = entry.offset;
      const res = this.readRange(item.path, entry.offset, entry.decoder);
      if (!res) continue;
      entry.offset = res.nextOffset;

      const combined = entry.partial + res.chunk;
      const endsWithNewline = combined.endsWith('\n');
      const rawLines = combined.split('\n');
      // Hold back any incomplete trailing line until the agent finishes writing `\n`.
      entry.partial = endsWithNewline ? '' : (rawLines.pop() ?? '');

      const lines = isInitialAttach ? rawLines.filter(Boolean) : rawLines;
      const events = lines.map(line => decodeTranscriptLine(line, entry.provider, entry.sessionId)).filter(ev => ev !== null);
      if (isInitialAttach && initialOffset && !events.some(ev => ev.detail?.request)) {
        const request = previousRequest(entry, initialOffset);
        if (request) {
          this.state.applyEvent({sessionId: entry.sessionId, provider: entry.provider, kind: 'session_start', detail: {request}});
          changed = true;
        }
      }
      for (const ev of events) {
        // On initial attach, avoid replaying historical turn_end into phantom completed dishes.
        if (isInitialAttach && ev.kind === 'turn_end') {
          this.state.applyEvent({ ...ev, kind: 'session_start', summary: 'Standing by at station' }, false);
        } else {
          this.state.applyEvent(ev, false);
        }
        changed = true;
      }
    }
    // Prune stale watched file entries to prevent unbounded Map growth.
    for (const [path, w] of this.watched) {
      if (now - w.lastSeenAt > RECENCY_WINDOW_MS * 2) {
        this.watched.delete(path);
      }
    }
    if (this.state.sweepStale(now)) changed = true;
    if (changed) this.onChange();
  }
}

interface DemoChefSeed {
  sessionId: string;
  name: string;
  provider: AgentProvider;
  station: CuisineStationId;
  dishes: readonly string[];
  tools: readonly string[];
}

const DEMO_CHEFS: readonly DemoChefSeed[] = [
  {
    sessionId: 'demo-kr-1', name: 'Antigravity · Frontend', provider: 'antigravity', station: 'korean',
    dishes: ['2.5D 씬 레이어 정리 중', 'UI 접근성 포커스 점검 중', '반응형 레이아웃 수정 중'],
    tools: ['edit_file', 'run_command', 'read_file'],
  },
  {
    sessionId: 'demo-kr-2', name: 'Claude Code · Auth API', provider: 'claude', station: 'korean',
    dishes: ['OAuth 토큰 갱신 로직 수정 중', '세션 미들웨어 리팩토링 중', '권한 테스트 검증 중'],
    tools: ['write_file', 'grep_search', 'run_command'],
  },
  {
    sessionId: 'demo-we-1', name: 'Codex CLI · Test Suite', provider: 'codex', station: 'western',
    dishes: ['단위 테스트 케이스 보강 중', 'FSM 경계 조건 검증 중', 'CI 빌드 스크립트 점검 중'],
    tools: ['edit_file', 'run_command', 'test_suite'],
  },
  {
    sessionId: 'demo-we-2', name: 'Claude Code · Reviewer', provider: 'claude', station: 'western',
    dishes: ['PR 변경 diff 보안 검토 중', '타입 정의 정합성 확인 중', '회귀 위험 구간 분석 중'],
    tools: ['read_file', 'verify_build', 'grep_search'],
  },
  {
    sessionId: 'demo-mx-1', name: 'Codex CLI · Worker', provider: 'codex', station: 'mexican',
    dishes: ['웹소켓 재연결 로직 구현 중', '상태 저장 atomic write 점검 중', 'JSONL 파서 엣지케이스 수정 중'],
    tools: ['edit_file', 'read_file', 'run_command'],
  },
  {
    sessionId: 'demo-mx-2', name: 'Gemini CLI · Docs', provider: 'gemini', station: 'mexican',
    dishes: ['README 영문/국문 문서 정리 중', '훅 설정 예제 검증 중'],
    tools: ['run_command', 'edit_file'],
  },
  {
    sessionId: 'demo-se-1', name: 'Antigravity · QA', provider: 'antigravity', station: 'southeast',
    dishes: ['브라우저 시각 회귀 검수 중', '테마 매니페스트 스키마 검증 중', '성능 프로파일링 중'],
    tools: ['edit_file', 'run_command', 'read_file'],
  },
  {
    sessionId: 'demo-cn-1', name: 'Codex CLI · Perf', provider: 'codex', station: 'chinese',
    dishes: ['렌더 루프 메모리 누수 점검 중', '번들 크기 최적화 중'],
    tools: ['run_command', 'edit_file'],
  },
  {
    sessionId: 'demo-jp-1', name: 'Claude Code · Security', provider: 'claude', station: 'japanese',
    dishes: ['로컬 포트 바인딩 및 헤더 검증 중', '경로 탈출 방어 로직 확인 중'],
    tools: ['read_file', 'verify_build'],
  },
];

export class DemoKitchenSimulator {
  private timer: ReturnType<typeof setInterval> | null = null;
  private tickCount = 0;

  constructor(private readonly state: KitchenHarnessState, private readonly onChange: () => void) {}

  seed(): void {
    const now = Date.now();
    for (const chef of DEMO_CHEFS) {
      this.state.applyEvent({
        sessionId: chef.sessionId,
        name: chef.name,
        provider: chef.provider,
        station: chef.station,
        kind: 'tool_start',
        toolName: chef.tools[0],
        summary: chef.dishes[0],
        timestamp: now,
      }, true);
    }
    // Seed realistic queued agent tasks & 3 unacknowledged deliverables
    this.state.addOrder('결제 API 예외 처리 보강', 'korean', true, now - 45_000, { provider: 'claude' });
    this.state.addOrder('E2E 회귀 테스트 케이스 추가', 'western', true, now - 20_000, { provider: 'codex' });
    const seedServed: Array<{ idx: number; summary: string; ago: number }> = [
      { idx: 1, summary: '로그인 세션 만료 버그 수정 완료', ago: 35_000 },
      { idx: 2, summary: 'FSM 단위 테스트 58건 통과', ago: 22_000 },
      { idx: 4, summary: '웹소켓 재연결 안정화 패치 완료', ago: 12_000 },
    ];
    for (const item of seedServed) {
      const chef = DEMO_CHEFS[item.idx]!;
      this.state.applyEvent({
        sessionId: chef.sessionId,
        name: chef.name,
        provider: chef.provider,
        station: chef.station,
        kind: 'turn_end',
        summary: item.summary,
        timestamp: now - item.ago,
      }, true);
      this.state.applyEvent({
        sessionId: chef.sessionId,
        name: chef.name,
        provider: chef.provider,
        station: chef.station,
        kind: 'tool_start',
        toolName: chef.tools[0],
        summary: chef.dishes[0],
        timestamp: now,
      }, true);
    }
    this.onChange();
  }

  start(): void {
    this.seed();
    this.timer = setInterval(() => this.step(), 3200);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  triggerScenario(kind: 'requires_action' | 'delegate' | 'done' | 'error'): void {
    const chef = DEMO_CHEFS[this.tickCount % DEMO_CHEFS.length]!;
    this.tickCount++;
    const summaryMap = {
      requires_action: '명령 실행 승인 대기 중 (?)',
      delegate: '하위 에이전트에 작업 위임',
      done: '작업 완료 — 결과물 확인 대기',
      error: '테스트 오류 발생 — 원인 분석 중',
    };
    this.state.applyEvent({
      sessionId: chef.sessionId,
      name: chef.name,
      provider: chef.provider,
      station: chef.station,
      kind: kind === 'done' ? 'turn_end' : kind,
      toolName: chef.tools[0],
      summary: summaryMap[kind],
    }, true);
    this.onChange();
  }

  private step(): void {
    if (this.state.getMode() === 'live') return;
    this.tickCount++;
    const chef = DEMO_CHEFS[this.tickCount % DEMO_CHEFS.length]!;
    const roll = this.tickCount % 11;
    const dish = chef.dishes[this.tickCount % chef.dishes.length]!;
    const tool = chef.tools[this.tickCount % chef.tools.length]!;

    if (roll === 5) {
      this.state.applyEvent({
        sessionId: chef.sessionId, name: chef.name, provider: chef.provider, station: chef.station,
        kind: 'requires_action', toolName: tool, summary: '승인 대기 중 — 확인 필요 (?)',
      }, true);
    } else if (roll === 8) {
      this.state.applyEvent({
        sessionId: chef.sessionId, name: chef.name, provider: chef.provider, station: chef.station,
        kind: 'turn_end', summary: `${dish.replace(' 중', '')} 완료`,
      }, true);
    } else if (roll === 10) {
      this.state.applyEvent({
        sessionId: chef.sessionId, name: chef.name, provider: chef.provider, station: chef.station,
        kind: 'delegate', toolName: 'invoke_subagent', summary: '하위 에이전트에 보조 작업 위임',
      }, true);
    } else {
      this.state.applyEvent({
        sessionId: chef.sessionId, name: chef.name, provider: chef.provider, station: chef.station,
        kind: 'tool_start', toolName: tool, summary: dish,
      }, true);
    }
    this.onChange();
  }
}
