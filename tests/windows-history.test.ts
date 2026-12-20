import { test, expect } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('desktop consent filters recent histories and never follows redirected projects', () => {
  const home=realpathSync(mkdtempSync(join(tmpdir(),'Cozy 한글 ')));
  const files=['.codex/sessions/2026/12/20/task-01234567.jsonl','.claude/projects/desk/12345678.jsonl',
    '.gemini/antigravity-cli/brain/testid/.system_generated/logs/transcript.jsonl','outside/other.jsonl'];
  try {
    for(const name of files) {
      mkdirSync(join(home,name,'..'),{recursive:true});writeFileSync(join(home,name),'{}\n');
    }
    symlinkSync(join(home,'outside'),join(home,'.claude/projects/redirect'),'junction');
    for (const [providers,expected] of Object.entries({none:[],claude:['claude'],codex:['codex'],agy:['antigravity'],
      'codex,claude,agy':['antigravity','claude','codex']})) {
      const probe=Bun.spawnSync([process.execPath,'-e',
        'import {discoverRecentTranscripts as discover} from "./src/server/sources.ts";console.log(JSON.stringify(discover().map(x=>x.provider).sort()))'],
        {env:{...process.env,COZY_WINDOWS_DESKTOP:'1',COZY_WINDOWS_HOME:home,COZY_APP_PROVIDERS:providers}});
      expect(probe.exitCode).toBe(0);
      expect(JSON.parse(probe.stdout.toString())).toEqual(expected);
    }
  } finally {rmSync(home,{recursive:true,force:true});}
});
