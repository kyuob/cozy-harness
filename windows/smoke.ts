import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { mkdtempSync,rmSync,mkdirSync,appendFileSync } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';

const app=join(import.meta.dir,'out',process.argv.includes('--store')?'store/app':'app');
const home=mkdtempSync(join(tmpdir(),'Cozy 검증 '));
const live=process.argv.includes('--fixtures');
const history=join(home,'.codex','sessions');
const events=join(history,'test-12345678.jsonl');
const send=(type:string,extra={})=>appendFileSync(events,JSON.stringify({type:'event_msg',payload:{type,...extra}})+'\n');
if(live) {
  mkdirSync(history,{recursive:true});
  send('user_message',{message:'예약 확인'});
  send('approval_request');
}
const token=randomBytes(32).toString('hex').toUpperCase();
const native=process.platform==='win32';
const proc=spawn(native?join(app,'CozyService.exe'):process.execPath,native?[]:[join(import.meta.dir,'service.ts')],{
  cwd:home,windowsHide:true,env:{
    HOME:home,USERPROFILE:home,SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:home,TMP:home,
    HOST:'127.0.0.1',PORT:'4318',COZY_APP_ACCESS:token,COZY_APP_PROVIDERS:live?'codex':'none',COZY_WINDOWS_HOME:home,COZY_HARNESS_STATE_PATH:join(home,'state.json'),COZY_HARNESS_ROOT:join(app,'assets')
  },stdio:['pipe','pipe','inherit']
});
proc.stdin.end('start\n');
const timeout=setTimeout(()=>proc.kill(),20000);
try {
  const lines=createInterface({input:proc.stdout});
  const [ready]=await Promise.race([once(lines,'line'),once(proc,'exit').then(()=>{throw Error('Service stopped before ready');})]);
  const port=/^COZY_READY (\d+)$/u.exec(ready)?.[1];assert(port);
  const base='http://127.0.0.1:'+port;
  for(const path of ['/api/snapshot','/api/themes','/api/hook','/ws','/api/council/status'])
    assert.equal((await fetch(base+path)).status,403,path);
  const headers={'X-Cozy-Session':token};
  const themes=await (await fetch(base+'/api/themes',{headers})).json() as {themes:{id:string}[]};
  assert.deepEqual(themes.themes.map(t=>t.id).sort(),['airport','buffet','coworking','library','studio']);
  assert.equal((await fetch(base+'/api/snapshot',{headers})).status,200);
  assert.equal((await fetch(base+'/api/snapshot',{headers:{...headers,Origin:'https://example.org'}})).status,403);
  if(live){
    const snapshot=async()=>await (await fetch(base+'/api/snapshot',{headers})).json() as {chefs:{state:string;synthetic:boolean}[],servedDishes:unknown[]};
    const until=async (ok:(s:Awaited<ReturnType<typeof snapshot>>)=>boolean)=>{
      for(let i=0;i<60;i++){if(ok(await snapshot()))return;await Bun.sleep(110);}
      throw Error('No matching snapshot');
    };
    await until(s=>s.chefs.some(c=>!c.synthetic&&c.state==='requires_action'));
    send('task_complete',{last_agent_message:'완료 확인'});
    await until(s=>s.servedDishes.length>0&&JSON.stringify(s.servedDishes).includes('완료 확인'));
    console.log('PASS synthetic Korean approval to completion card');
  }
  console.log('PASS isolated desktop service, five themes, loopback and token checks',native?'Windows binary':'host TS');
} finally {
  clearTimeout(timeout);
  const ended=once(proc,'exit');
  if (proc.exitCode===null && proc.signalCode===null) {proc.kill();await ended;}
  rmSync(home,{recursive:true,force:true});
}
