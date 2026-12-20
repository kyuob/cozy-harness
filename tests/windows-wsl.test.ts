import { test,expect } from 'bun:test';
import { mkdirSync, writeFileSync, mkdtempSync, realpathSync, rmSync, appendFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { reader,wslArgs,WslTail } from '../src/server/wsl.ts';
import { KitchenHarnessState } from '../src/server/fsm.ts';

test('no WSL without a named distribution and explicit selections',()=>{
  for(const name of ['','--bad','x;command','../root','a b'])expect(wslArgs(name,'codex')).toEqual([]);
  expect(wslArgs('Ubuntu','none')).toEqual([]);
  expect(wslArgs('Ubuntu-24.04','codex')).toEqual(['--distribution','Ubuntu-24.04','--exec','/usr/bin/python3','-I','-S','-','codex']);
});
test.skipIf(process.platform==='win32')('isolated POSIX WSL reader ignores symlinks, deduplicates bytes and reads only complete events',()=>{
  const home=realpathSync(mkdtempSync(join(tmpdir(),'WSL 한글 ')));
  const sessions=join(home,'.codex/sessions');
  const entry=join(sessions,'test.jsonl');
  const event=(type:string)=>JSON.stringify({type:'event_msg',payload:{type}});
  try{
    mkdirSync(sessions,{recursive:true});
    writeFileSync(entry,event('approval_request')+'\n');
    symlinkSync(entry,join(sessions,'link.jsonl'));
    const read=()=>{
      const p=Bun.spawnSync(['python3','-I','-S','-c',reader,'codex'],{env:{HOME:home,PATH:process.env.PATH}});
      expect(p.exitCode).toBe(0);
      return p.stdout.toString().trim().split('\n');
    };
    const tail=new WslTail(),state=new KitchenHarnessState();
    const lines=read();expect(lines.length).toBe(1);
    expect(tail.consume(lines[0],'claude',state)).toBe(false);
    expect(tail.consume('bad line\n'+lines[0],'codex',state)).toBe(true);
    expect(state.snapshot(Date.now(),'live').chefs.some(c=>c.state==='requires_action')).toBe(false);
    expect(tail.consume(lines[0],'codex',state)).toBe(false);
    appendFileSync(entry,event('task_complete'));
    expect(tail.consume(read()[0],'codex',state)).toBe(false);
    appendFileSync(entry,'\n');
    expect(tail.consume(read()[0],'codex',state)).toBe(true);
    expect(state.snapshot(Date.now(),'live').servedDishes.length).toBe(1);
  }finally{rmSync(home,{recursive:true,force:true});}
});
