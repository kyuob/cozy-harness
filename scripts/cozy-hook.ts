import { hookUrl } from '../src/server/port.ts';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { STATIONS, type AgentProvider, type HarnessHookEvent } from '../src/shared/types.ts';

const TIMEOUT_MS = 250;
const providers: readonly AgentProvider[] = ['claude', 'codex', 'antigravity', 'gemini', 'custom'];
const nativeKinds = new Map<string, HarnessHookEvent['kind']>([
  ['SessionStart', 'session_start'],
  ['UserPromptSubmit', 'turn_start'],
  ['PreInvocation', 'turn_start'],
  ['PreToolUse', 'tool_start'],
  ['PostToolUse', 'tool_end'],
  ['PermissionRequest', 'requires_action'],
  ['SubagentStart', 'delegate'],
  ['Stop', 'turn_end'],
  ['PostToolUseFailure', 'error'],
  ['SessionEnd', 'session_end'],
]);
const kinds = [...nativeKinds.values()];

function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

async function readStdin(): Promise<Record<string, unknown>> {
  if (process.stdin.isTTY) return {};
  const input = await Promise.race([Bun.stdin.text(), Bun.sleep(TIMEOUT_MS).then(() => '')]);
  return input.trim() ? asObject(JSON.parse(input)) : {};
}

function watchedSessionId(input: Record<string, unknown>, provider?: AgentProvider): string | undefined {
  const nativeId = asString(input.session_id) ?? asString(input.conversationId);
  const transcriptPath = asString(input.transcript_path);
  const transcriptId = transcriptPath?.endsWith('.jsonl') ? basename(transcriptPath, '.jsonl') : undefined;
  const sessionId = provider === 'claude' || provider === 'codex' ? transcriptId || nativeId : nativeId;
  if (!sessionId?.trim()) return undefined;
  // Use the same IDs as the transcript watcher for native provider payloads.
  switch (provider) {
    case 'claude': return `claude:${sessionId.slice(0, 8)}`;
    case 'codex': return `codex:${sessionId.slice(-8)}`;
    case 'antigravity': return `agy:${sessionId.slice(0, 8)}`;
    default: return sessionId;
  }
}

async function sendHook(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      session: { type: 'string' },
      provider: { type: 'string' },
      kind: { type: 'string' },
      tool: { type: 'string' },
      summary: { type: 'string' },
    },
  });
  const input = values.session && values.kind ? {} : await readStdin();
  const provider = providers.find((candidate) => candidate === (values.provider ?? input.provider));
  const sessionId = values.session ?? asString(input.sessionId) ?? watchedSessionId(input, provider);
  const nativeKind = asString(input.hook_event_name) ?? asString(input.hookEventName);
  const rawKind = values.kind ?? input.kind ?? nativeKinds.get(nativeKind ?? '');
  const kind = kinds.find((candidate) => candidate === rawKind);
  if (!sessionId?.trim() || !kind) return;

  const event: HarnessHookEvent = {
    sessionId,
    taskId: asString(input.taskId),
    checks: input.checks as HarnessHookEvent['checks'],
    provider,
    kind,
    toolName: values.tool ?? asString(input.toolName) ?? asString(input.tool_name) ?? asString(asObject(input.toolCall).name),
    summary: values.summary ?? asString(input.summary),
    detail: nativeKind === 'UserPromptSubmit' && typeof input.prompt === 'string'
      ? { request: input.prompt.slice(0, 200) }
      : nativeKind === 'Stop' && typeof input.last_assistant_message === 'string'
        ? { report: input.last_assistant_message.slice(0, 200) } : undefined,
    name: asString(input.name),
    cwd: input.cwd === null ? null : asString(input.cwd),
    parentId: input.parentId === null ? null : asString(input.parentId),
    station: STATIONS.find(({ id }) => id === input.station)?.id,
    timestamp: typeof input.timestamp === 'number' && Number.isFinite(input.timestamp) ? input.timestamp : undefined,
  };

  await postHook(event);
}

function postHook(payload: unknown) {
  return fetch(hookUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

export async function probeHook(): Promise<boolean> {
  const nonce = crypto.randomUUID();
  try {
    const response = await postHook({ kind: 'probe', nonce });
    return response.ok && (await response.json())?.probe === nonce;
  } catch {
    return false;
  }
}

/** Read one hook event from stdin + flags and post it to the dashboard. Always exits 0 so agents never block. */
export async function runHook(args: string[] = Bun.argv.slice(2)): Promise<never> {
  try {
    await sendHook(args);
  } catch {
    // Hook delivery is best effort.
  }
  process.exit(0);
}

if (import.meta.main) await runHook();
