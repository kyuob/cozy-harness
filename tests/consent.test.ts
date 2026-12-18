import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Consent } from '../src/server/consent.ts';

const input = { prompt: 'Review this', agents: ['codex', 'claude'], moderator: 'codex', mode: 'debate', demo: false } as const;
const request = () => ({ ...input, agents: [...input.agents] });

test('the server consumes only the reviewed snapshot once, and counts CLI calls', async () => {
  const c = new Consent();
  const first = await c.preview(request(), []);
  expect(first.calls).toBe(5);
  const second = await c.preview({ ...request(), agents: ['codex'] }, []);
  expect(second.calls).toBe(1);
  expect(c.consume(first.ticket)).toBeUndefined();
  expect(c.consume(second.ticket)?.request.prompt).toBe(input.prompt);
  expect(c.consume(second.ticket)).toBeUndefined();
  const third = await c.preview({ ...request(), mode: 'fast' }, []);
  expect(third.calls).toBe(3);
  c.consume(third.ticket);
  await expect(c.preview({ ...request(), demo: true }, [])).rejects.toThrow();
  await expect(c.preview({ ...request(), workspacePath: '/other' }, [])).rejects.toThrow();
});

test('post-preview edits cannot enter the approved context', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cozy-consent-'));
  try {
    const c = new Consent();
    writeFileSync(join(root, 'README.md'), 'visible example');
    const preview = await c.preview({ ...request(), workspacePath: root }, [root]);
    expect(preview.context).toContain('visible example');
    writeFileSync(join(root, 'README.md'), 'not approved');
    const approved = c.consume(preview.ticket);
    expect(approved?.pack.text).toBe(preview.context);
    expect(approved?.pack.text).not.toContain('not approved');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
