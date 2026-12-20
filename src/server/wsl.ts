import {win32} from 'node:path';
import type { AgentProvider } from '../shared/types.ts';
import { connected } from './connections.ts';
import { decodeTranscriptLine } from './sources.ts';
import type { KitchenHarnessState } from './fsm.ts';

// Fixed, isolated interpreter script. Only selected recent JSONL tails cross the pipe.
// No workspace code, shell, prompts in arguments, persistent mirror or Linux CLI installation.
export const reader=String.raw`
import os,sys,time,json,stat,hashlib,signal,base64
signal.alarm(7)
home=os.path.expanduser("~")
roots={"codex":(".codex/sessions",4),"claude":(".claude/projects",1),"agy":(".gemini/antigravity-cli/brain",3)}
candidates=[]
budget=12000
def visit(fd,kind,depth,rel):
    global budget
    with os.scandir(fd) as files:
        for entry in files:
            budget-=1
            if budget<0:return
            try:
                st=entry.stat(follow_symlinks=False)
                if stat.S_ISDIR(st.st_mode) and depth>0:
                    sub=os.open(entry.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_DIRECTORY,dir_fd=fd)
                    try:visit(sub,kind,depth-1,rel+"/"+entry.name)
                    finally:os.close(sub)
                elif stat.S_ISREG(st.st_mode) and st.st_nlink==1 and entry.name.endswith(".jsonl") and 0<=time.time()-st.st_mtime<600:
                    if kind=="agy" and (entry.name!="transcript.jsonl" or not rel.endswith("/.system_generated/logs")):continue
                    candidates.append((st.st_mtime,kind,rel+"/"+entry.name,st.st_dev,st.st_ino))
            except OSError:pass
for kind in sys.argv[1:]:
    top,depth=roots[kind]
    path=os.path.join(home,top)
    if os.path.realpath(path)!=path:continue
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_DIRECTORY)
        try:visit(fd,kind,depth,top)
        finally:os.close(fd)
    except OSError:pass
for _,kind,rel,dev,ino in sorted(candidates,reverse=True)[:8]:
    try:
        path=os.path.join(home,rel)
        if os.path.realpath(path)!=path:continue
        with os.fdopen(os.open(path,os.O_RDONLY|os.O_NONBLOCK|os.O_NOFOLLOW),"rb") as f:
            st=os.fstat(f.fileno())
            if st.st_ino!=ino or st.st_dev!=dev or not stat.S_ISREG(st.st_mode) or st.st_nlink!=1:continue
            start=max(st.st_size-65536,0)
            f.seek(start)
            data=f.read(65536)
            key=hashlib.sha256((rel+str(ino)).encode()).hexdigest()[:16]
            print(json.dumps([kind,key,start,base64.b64encode(data).decode()]))
    except OSError:pass
`;

export function wslArgs(distro:string,selection:string) {
  if(!/^[\w][\w.-]{0,63}$/.test(distro))return [];
  const enabled=['codex','claude','agy'].filter(k=>connected(k,selection));
  return enabled.length?['--distribution',distro,'--exec','/usr/bin/python3','-I','-S','-',...enabled]:[];
}

export class WslTail {
  private offsets=new Map<string,number>();
  consume(raw:string,selection:string,state:KitchenHarnessState){
    let changed=false;
    for(const row of raw.trim().split('\n').slice(0,8)){
      if(!row)continue;
      let values;
      try {values=JSON.parse(row);}catch{continue;}
      if(!Array.isArray(values)||values.length!==4)continue;
      const [kind,key,start,base64]=values;
      if(!['codex','agy','claude'].includes(kind)||!connected(kind,selection)||!/^[a-f0-9]{16}$/.test(key)||
         !Number.isSafeInteger(start)||start<0||typeof base64!=='string'||base64.length>88000)continue;
      const id='wsl:'+kind+':'+key;
      const bytes=Buffer.from(base64,'base64');
      const seen=this.offsets.get(id);
      const initial=seen===undefined || seen>start+bytes.length || seen<start;
      const begin=initial ? (start?bytes.indexOf(10)+1:0):seen-start;
      const end=bytes.lastIndexOf(10)+1;
      if(end<=begin)continue;
      for(const line of bytes.subarray(begin,end).toString('utf8').split('\n')){
        const ev=decodeTranscriptLine(line, (kind==='agy'?'antigravity':kind) as AgentProvider,id);
        if(!ev)continue;
        delete ev.cwd; // WSL paths must never cause a Windows project lookup.
        state.applyEvent(initial&&(ev.kind==='turn_end'||ev.kind==='requires_action')?{...ev,kind:'session_start'}:ev,false);
        changed=true;
      }
      this.offsets.set(id,start+end);
      if(this.offsets.size>512)this.offsets.delete(this.offsets.keys().next().value!);
    }
    return changed;
  }
}

export function watchWsl(state:KitchenHarnessState,notify:()=>void) {
  const selection=process.env.COZY_APP_PROVIDERS??'none';
  const args=wslArgs(process.env.COZY_WSL??'',selection);
  if(process.platform!=='win32'||process.env.COZY_WINDOWS_DESKTOP!=='1'||!args.length)return ()=>{};
  const exe=win32.join(process.env.SystemRoot??'C:\\Windows','System32','wsl.exe');
  const scanner=new WslTail();
  let stopped=false, timer:Timer|undefined,kill:(()=>void)|undefined;
  let ok:boolean|undefined;
  async function poll(){
    let success=false;
    try {
      const child=Bun.spawn([exe,...args],{stdin:new Blob([reader]),stdout:'pipe',stderr:'ignore',windowsHide:true,
        env:{SystemRoot:process.env.SystemRoot,USERPROFILE:process.env.USERPROFILE,LOCALAPPDATA:process.env.LOCALAPPDATA}});
      kill=()=>child.kill();
      const limit=setTimeout(kill,9500);
      try{
        const [code,data]=await Promise.all([child.exited,new Response(child.stdout).text()]);
        if(code===0&&!stopped&&data.length<750000) {
          if(scanner.consume(data,selection,state))notify();
          success=true;
        }
      }finally{clearTimeout(limit);kill=undefined;}
    } catch { /* Optional WSL failures never block Windows tracking. */ }
    if(stopped)return;
    if(ok!==success){ok=success;console.log(success?'WSL_READY':'WSL_OFFLINE');}
    timer=setTimeout(poll,success?6000:60000);
  }
  void poll();
  return ()=>{stopped=true;clearTimeout(timer);kill?.();};
}
