import { describe, expect, test } from 'bun:test';
import { hookPrefix, mergeAntigravityHooks, mergeClaudeHooks, mergeCodexHooks } from '../scripts/cli-tools.ts';

describe('cli-tools hook mergers', () => {
  test('mergeClaudeHooks preserves existing hooks and is idempotent', () => {
    const existing = {
      model: 'claude-opus',
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo keep' }] }],
      },
    };
    const first = mergeClaudeHooks(existing, '/abs/scripts/cozy-hook.ts');
    expect(first.changed).toBe(true);
    expect(first.next.model).toBe('claude-opus');
    const pre = (first.next.hooks as Record<string, unknown[]>).PreToolUse!;
    expect(pre.length).toBe(2);
    expect((first.next.hooks as Record<string, unknown[]>).PermissionRequest?.length).toBe(1);

    const second = mergeClaudeHooks(first.next, '/abs/scripts/cozy-hook.ts');
    expect(second.changed).toBe(false);
  });

  test('mergeCodexHooks adds PreToolUse, PostToolUse, Stop and is idempotent', () => {
    const first = mergeCodexHooks({}, '/abs/scripts/cozy-hook.ts');
    expect(first.changed).toBe(true);
    const hooks = first.next.hooks as Record<string, unknown[]>;
    expect(hooks.PreToolUse?.length).toBe(1);
    expect(hooks.PostToolUse?.length).toBe(1);
    expect(hooks.Stop?.length).toBe(1);

    const second = mergeCodexHooks(first.next, '/abs/scripts/cozy-hook.ts');
    expect(second.changed).toBe(false);
  });

  test('mergeAntigravityHooks creates named cozy-harness group and preserves others', () => {
    const first = mergeAntigravityHooks({ existingGroup: { Stop: [] } }, '/abs/scripts/cozy-hook.ts');
    expect(first.changed).toBe(true);
    expect(first.next.existingGroup).toBeDefined();
    expect(first.next['cozy-harness']).toBeDefined();

    const second = mergeAntigravityHooks(first.next, '/abs/scripts/cozy-hook.ts');
    expect(second.changed).toBe(false);
  });
});

describe('compiled binary hooks', () => {
  test('binary path uses "<binary>" hook and is detected as already installed', () => {
    const first = mergeClaudeHooks({}, '/Applications/Cozy.app/Contents/Resources/cozy-harness');
    const cmd = JSON.stringify(first.next);
    expect(cmd).toContain('\\"/Applications/Cozy.app/Contents/Resources/cozy-harness\\" hook --provider claude');
    expect(cmd).not.toContain('bun ');
    const second = mergeClaudeHooks(first.next, '/Applications/Cozy.app/Contents/Resources/cozy-harness');
    expect(second.changed).toBe(false);
  });

  test('hookPrefix picks bun for scripts', () => {
    expect(hookPrefix('/x/scripts/cozy-hook.ts')).toBe('bun "/x/scripts/cozy-hook.ts"');
    expect(hookPrefix('/x/cozy-harness')).toBe('"/x/cozy-harness" hook');
  });
});

test('setup repairs only missing provider events, including partial Antigravity groups', () => {
  for (const [merge, key] of [[mergeClaudeHooks, 'hooks'], [mergeCodexHooks, 'hooks'], [mergeAntigravityHooks, 'cozy-harness']] as const) {
    const first = merge({}).next;
    const hooks = first[key] as Record<string, unknown[]>;
    const keep = [{ hooks: [{ type: 'command', command: 'echo cozy-hook.ts --provider claude' }] }];
    hooks.Stop = keep;
    const repaired = merge(first);
    const next = repaired.next[key] as Record<string, unknown[]>;
    expect(repaired.changed).toBe(true);
    expect(next.Stop).toHaveLength(2);
    expect(next.Stop![0]).toEqual(keep[0]);
    expect(next.PreToolUse).toEqual(hooks.PreToolUse);
    expect(merge(repaired.next).changed).toBe(false);
  }
});
