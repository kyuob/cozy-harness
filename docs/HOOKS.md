# Send agent events to Cozy Harness

Cozy Harness discovers recent local transcripts from Claude Code, Codex CLI, and Antigravity CLI automatically. Hooks add explicit lifecycle events or let you bring your own agent. Start Cozy Harness and keep it in **Live** mode (the default) to see hook activity.

The examples use Bun and a POSIX shell. Replace `/path/to/cozy-harness` with your checkout's absolute path. If Bun is missing from the hook's `PATH`, use its absolute path too. Merge the example into your existing hook configuration.

## Claude Code

Add this to `.claude/settings.json` for a project or `~/.claude/settings.json` for your user. Claude runs these command hooks asynchronously and passes the event JSON on stdin. [Claude Code hook reference](https://code.claude.com/docs/en/hooks)

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider claude", "async": true }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider claude", "async": true }] }],
    "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider claude", "async": true }] }],
    "PostToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider claude", "async": true }] }],
    "PermissionRequest": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider claude", "async": true }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider claude", "async": true }] }],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider claude", "async": true }] }]
  }
}
```

## Codex CLI

Add this to `~/.codex/hooks.json` or `.codex/hooks.json` in a trusted project. If you set `CODEX_HOME`, use `hooks.json` inside that directory for your user configuration. Open `/hooks` in Codex to review and trust the new commands. Use a Codex version that supports asynchronous command hooks. [Codex hook reference](https://learn.chatgpt.com/docs/hooks)

```json
{
  "hooks": {
    "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider codex", "async": true, "timeout": 2 }] }],
    "PostToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider codex", "async": true, "timeout": 2 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider codex", "async": true, "timeout": 2 }] }]
  }
}
```

## Antigravity CLI

Add this named hook group to `.agents/hooks.json` in the project or `~/.gemini/config/hooks.json` for your user. Use `/hooks` to check that Antigravity loaded it. The shell reads the hook payload, starts the sender in the background with its streams detached, and immediately returns the event's neutral JSON response. The `PreToolUse` response leaves the usual permission checks in effect. [Google Antigravity hook reference](https://antigravity.google/docs/hooks/)

```json
{
  "cozy-harness": {
    "PreToolUse": [{
      "matcher": "*",
      "hooks": [{
        "type": "command",
        "command": "payload=$(cat); (printf '%s' \"$payload\" | bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider antigravity) </dev/null >/dev/null 2>&1 & printf '%s\\n' '{\"decision\":\"allow\"}'",
        "timeout": 2
      }]
    }],
    "PostToolUse": [{
      "matcher": "*",
      "hooks": [{
        "type": "command",
        "command": "payload=$(cat); (printf '%s' \"$payload\" | bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider antigravity) </dev/null >/dev/null 2>&1 & printf '%s\\n' '{}'",
        "timeout": 2
      }]
    }],
    "Stop": [{
      "type": "command",
      "command": "payload=$(cat); (printf '%s' \"$payload\" | bun \"/path/to/cozy-harness/scripts/cozy-hook.ts\" --provider antigravity) </dev/null >/dev/null 2>&1 & printf '%s\\n' '{\"decision\":\"\"}'",
      "timeout": 2
    }]
  }
}
```

## Generic HTTP hook

`POST /api/hook` accepts a JSON object with `sessionId` and `kind`. Use the same ID throughout one session and a distinct ID for each concurrent session. `provider` defaults to `custom`, while `toolName` and `summary` are optional. The request schema is in [src/shared/types.ts](../src/shared/types.ts).

```sh
(curl --silent --output /dev/null --max-time 0.25 \
  --header 'Content-Type: application/json' \
  --data-binary '{"sessionId":"example-session","provider":"custom","kind":"tool_start","toolName":"run_command","summary":"Running tests"}' \
  "${COZY_HARNESS_URL:-http://127.0.0.1:4318/api/hook}" || true) </dev/null >/dev/null 2>&1 &
```

| Activity | `kind` |
| --- | --- |
| Start or end a session | `session_start`, `session_end` |
| Start or finish a turn | `turn_start`, `turn_end` |
| Start or finish a tool call | `tool_start`, `tool_end` |
| Await approval, delegate, or report an error | `requires_action`, `delegate`, `error` |

## Use the Bun sender directly

Run either command from the checkout. Both send the same event.

```sh
bun scripts/cozy-hook.ts --session example-session --provider custom \
  --kind tool_start --tool run_command --summary 'Running tests'

printf '%s\n' '{"sessionId":"example-session","provider":"custom","kind":"tool_start","toolName":"run_command","summary":"Running tests"}' \
  | bun scripts/cozy-hook.ts
```

Set `COZY_HARNESS_URL` to the full endpoint URL when Cozy Harness runs on a different port or host. The sender makes one request with a 250 ms timeout, emits no output, and exits with status `0` even if the event cannot be delivered. Native hooks forward the session ID, provider, lifecycle event, tool name, and working directory. Events from background hooks can arrive out of order.
