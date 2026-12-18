import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {expect, test} from 'bun:test';
import {connected} from '../src/server/connections.ts';

test('desktop defaults deny omitted providers including empty selection', () => {
  for (const id of ['claude','codex','antigravity','agy','gemini','custom']) expect(connected(id,'')).toBe(false);
  expect(connected('codex','claude,agy')).toBe(false);
  expect(connected('claude','claude,agy')).toBe(true);
  expect(connected('antigravity','agy')).toBe(true);
  expect(connected('gemini','agy')).toBe(true);
  expect(connected('codex','codex-test')).toBe(false);
});

test('desktop transcript discovery respects selections before reading histories', () => {
  const home = mkdtempSync(join(tmpdir(), 'cozy-tools-'));
  try {
    for (const fixture of ['.codex/sessions/2026/01/01/a.jsonl', '.claude/projects/demo/a.jsonl',
      '.gemini/antigravity-cli/brain/example/.system_generated/logs/transcript.jsonl']) {
      const file = join(home, fixture);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '{}\n');
    }
    for (const [selected, result] of [['', []], ['codex',['codex']], ['agy,claude',['antigravity','claude']]] as const) {
      const script = "import { discoverRecentTranscripts } from './src/server/sources.ts'; console.log(JSON.stringify(discoverRecentTranscripts().map(f=>f.provider).sort()))";
      const r = Bun.spawnSync([process.execPath, '-e', script], { env: { HOME: home, COZY_APP_PROVIDERS: selected } });
      expect(r.exitCode).toBe(0);
      expect(JSON.parse(r.stdout.toString())).toEqual(result);
    }
  } finally { rmSync(home, { recursive:true, force:true }); }
});
