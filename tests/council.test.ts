import { existsSync, realpathSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CouncilBusy, CouncilManager, councilCommand, councilEnv, councilPrompt, runCommand, shortBubble,
} from '../src/server/council.ts';
import { COUNCIL_AGENTS, type CouncilEvent } from '../src/shared/types.ts';

test('CLI arguments keep prompt data separate and restrict cwd and environment', () => {
  const prompt = '질문 $(echo test)\n"quoted"';
  const env = councilEnv({ HOME: '/example', PATH: '/bin:.:/usr/bin', XDG_CONFIG_HOME: '/cfg',
    OPENAI_API_KEY: 'private', ANTHROPIC_API_KEY: 'private', NODE_OPTIONS: '--inspect' });
  expect(Object.keys(env).sort()).toEqual(['HOME', 'PATH', 'XDG_CONFIG_HOME']);
  expect(env.PATH.split(':')).toEqual(['/bin', '/usr/bin', '/opt/homebrew/bin', '/usr/local/bin', '/example/.local/bin']);
  const base = { env, cwd: join(tmpdir(), 'cozy-council-sandbox'), stdin: prompt };
  expect(councilCommand('codex', prompt, env)).toEqual({
    ...base, argv: ['codex', 'exec', '--skip-git-repo-check', '--sandbox', 'read-only', '-'],
  });
  expect(councilCommand('claude', prompt, env)).toEqual({ ...base, argv: ['claude', '-p', '--tools', ''] });
  expect(councilCommand('agy', prompt, env)).toEqual({
    ...base, stdin: null, argv: ['agy', '--disable-slash-commands', '-p', prompt],
  });
  expect(councilCommand('gemini', prompt, env)).toEqual({
    ...base, argv: ['gemini', '-p', 'Answer the request supplied on stdin.'],
  });
});

test('demo answers in parallel, reviews only anonymous peers, then synthesizes', async () => {
  const events: CouncilEvent[] = [];
  const manager = new CouncilManager(event => events.push(event), 1);
  const { done, runId } = manager.start({ prompt: '어떻게 시작할까요?', demo: true, moderator: 'agy' });
  expect(manager.status().activeRun?.runId).toBe(runId);
  const run = await done;
  expect(run.state).toBe('completed');
  expect(manager.status().activeRun).toBeNull();
  expect(manager.status().lastRun).toEqual(run);
  expect(events.at(-1)?.run.state).toBe('completed');
  expect(events.length).toBe(15);
  expect(run.speeches.map(s => s.phase + Number(s.thinking))).toEqual([
    'answer1', 'answer1', 'answer1', 'answer0', 'answer0', 'answer0',
    'feedback1', 'feedback1', 'feedback1', 'feedback0', 'feedback0', 'feedback0',
    'synthesis1', 'synthesis0',
  ]);
  expect(run.speeches.at(-1)?.agent).toBe('agy');
  for (const agent of COUNCIL_AGENTS) {
    const event = events.find(e => e.speech?.agent === agent && e.speech.phase === 'feedback')!;
    const prompt = councilPrompt(event.run, agent, 'feedback');
    expect(prompt).toContain('Response A');
    expect(prompt).toContain('Response B');
    expect(prompt).not.toMatch(/codex|claude|agy/i);
    for (const answer of run.speeches.filter(s => !s.thinking && s.phase === 'answer')) {
      expect(prompt.includes(answer.text)).toBe(answer.agent !== agent);
    }
  }
  const final = councilPrompt(run, 'agy', 'synthesis');
  for (const speech of run.speeches) {
    expect(speech.bubble.length).toBeGreaterThan(0);
    expect(speech.bubble.length).toBeLessThanOrEqual(68);
    if (!speech.thinking && speech.phase !== 'synthesis') expect(final).toContain(speech.text);
  }
  expect(shortBubble('## **제목**\n- [링크](url)')).toBe('제목 링크');
  expect(shortBubble('가'.repeat(100))).toHaveLength(68);
});

test('rejects invalid options, locks until cancellation settles and permits fast restart', async () => {
  const manager = new CouncilManager(() => {}, 5);
  for (const prompt of ['', '  ', 'x'.repeat(4001)]) expect(() => manager.start({ prompt, demo: true })).toThrow();
  expect(() => manager.start({ prompt: 'test', agents: ['agy'], moderator: 'codex', demo: true })).toThrow();
  const request = { prompt: 'test', demo: true };
  const first = manager.start(request);
  expect(() => manager.start(request)).toThrow(CouncilBusy);
  manager.cancel();
  expect((await first.done).state).toBe('cancelled');
  expect(manager.status().lastRun?.speeches.every(s => s.thinking)).toBe(true);
  const next = await manager.start({ ...request, mode: 'fast' }).done;
  expect(next.speeches.map(s => s.phase)).not.toContain('feedback');
  expect(next.state).toBe('completed');
});

test('real subprocess reads stdin in isolation and abort terminates the process', async () => {
  const command = councilCommand('claude', '질문');
  const output = await runCommand({
    ...command, argv: [process.execPath, '-e', 'console.log(JSON.stringify([process.cwd(), await Bun.stdin.text()]))'],
  }, new AbortController().signal);
  expect(JSON.parse(output)).toEqual([realpathSync(command.cwd), '질문']);
  const controller = new AbortController();
  const pending = runCommand({ ...command, argv: ['/bin/sleep', '30'], stdin: null }, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
}, 3000);

test('manager discovers fixture CLIs and cancels a running CLI process group', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'cozy-council-test-'));
  const originalPath = process.env.PATH;
  try {
    for (const id of COUNCIL_AGENTS) {
      const file = join(bin, id);
      writeFileSync(file, `#!${process.execPath}
const prompt = ${id === 'agy' ? 'process.argv.at(-1)' : 'await Bun.stdin.text()'};
if (prompt.includes('WAIT_FOR_CANCEL')) {
  const worker = Bun.spawn(['/bin/sleep', '30']);
  await Bun.write(${JSON.stringify(join(bin, 'pid'))}, String(worker.pid));
  await worker.exited;
}
console.log(prompt.includes('Response A') ? '검토' : '답변');
`, { mode: 0o700 });
    }
    process.env.PATH = bin + ':' + originalPath;
    for (const id of COUNCIL_AGENTS) expect(Bun.which(id, { PATH: process.env.PATH })).toBe(join(bin, id));
    const manager = new CouncilManager(() => {});
    const run = await manager.start({ prompt: 'fixture' }).done;
    expect(run.state).toBe('completed');
    expect(run.speeches.filter(s => !s.thinking).map(s => s.text)).toEqual([
      '답변', '답변', '답변', '검토', '검토', '검토', '검토',
    ]);
    const pending = manager.start({ prompt: 'WAIT_FOR_CANCEL', agents: ['codex'] });
    const pid = Bun.file(join(bin, 'pid'));
    try {
      for (let i = 0; i < 100 && !existsSync(join(bin, 'pid')); i++) await Bun.sleep(10);
      expect(existsSync(join(bin, 'pid'))).toBe(true);
    } finally {
      manager.cancel();
    }
    expect((await pending.done).state).toBe('cancelled');
    const worker = Number(await pid.text());
    expect(() => process.kill(worker, 0)).toThrow();
  } finally {
    process.env.PATH = originalPath;
    rmSync(bin, { recursive: true, force: true });
  }
});

test('known workspace enriches every peer and synthesis with the same safe requests', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'council-evidence-')));
  const originalPath = process.env.PATH;
  try {
    writeFileSync(join(dir, 'README.md'), 'shared introduction');
    writeFileSync(join(dir, '.env'), 'hidden');
    for (const id of COUNCIL_AGENTS) {
      writeFileSync(join(dir, id + '.txt'), 'detail for ' + id);
      writeFileSync(join(dir, id), `#!${process.execPath}
const prompt = ${id === 'agy' ? 'process.argv.at(-1)' : 'await Bun.stdin.text()'};
const phase = prompt.includes('Feedback A') ? 'final' : prompt.includes('Response A') ? 'review' : 'answer';
await Bun.write(${JSON.stringify(join(dir, id + '-'))} + phase, prompt);
console.log(phase === 'answer' ? '답변\\nNEED_FILES: ${id}.txt, .env, ../outside' : '검토');
`, { mode: 0o700 });
    }
    process.env.PATH = dir + ':' + originalPath;
    const workspaces = [{ id: '0', name: 'fixture', path: dir }];
    const manager = new CouncilManager(() => {}, 1, () => workspaces);
    expect(manager.status().workspaces).toEqual(workspaces);
    const input = { prompt: 'inspect', workspacePath: dir };
    expect(() => manager.start({ ...input, workspacePath: dir + '/..' })).toThrow('워크스페이스');
    const demo = await manager.start({ ...input, demo: true }).done;
    expect(demo.workspaceName).toBeUndefined();
    const run = await manager.start(input).done;
    expect(run.state).toBe('completed');
    expect(run.workspaceName).toBe('fixture');
    expect(run.contextFiles).toEqual(['README.md']);
    expect(run.requestedFiles).toEqual(COUNCIL_AGENTS.map(id => id + '.txt'));
    expect(JSON.stringify(run)).not.toMatch(/NEED_FILES|shared introduction|detail for/);
    const read = (name: string) => Bun.file(join(dir, name)).text();
    const first = await read('codex-answer');
    expect(first).toContain('README.md:1 shared introduction');
    expect(first).toContain('NEED_FILES:');
    expect(first).not.toContain('detail for');
    for (const id of COUNCIL_AGENTS) expect(await read(id + '-answer')).toBe(first);
    const final = await read('codex-final');
    const extra = final.slice(final.indexOf('<round2_requested_files'));
    for (const id of COUNCIL_AGENTS) expect(extra).toContain(id + '.txt:1 detail for ' + id);
    for (const name of ['codex-review', 'claude-review', 'agy-review', 'codex-final']) {
      const prompt = await read(name);
      expect(prompt).toContain('Response A');
      expect(prompt).toEndWith(extra);
      expect(prompt).not.toMatch(/NEED_FILES|hidden/);
    }
    const single = await manager.start({ ...input, agents: ['codex'] }).done;
    expect(single.requestedFiles).toBeUndefined();
    expect(single.speeches.at(-1)?.text).toBe('답변');
  } finally {
    process.env.PATH = originalPath;
    rmSync(dir, { recursive: true, force: true });
  }
});
