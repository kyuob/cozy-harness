import {win32} from 'node:path';
import {existsSync} from 'node:fs';

export const onWindows = process.platform==='win32' && process.env.COZY_WINDOWS_DESKTOP==='1';
export const localDrive = (path:string)=>/^[a-z]:[\\/]/i.test(path) && !path.slice(2).includes(':');

export function workerEnvironment(source:NodeJS.ProcessEnv) {
  const env:Record<string,string>={};
  const keep=/^(SystemRoot|WINDIR|USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|PATHEXT|ProgramFiles|ProgramFiles\(x86\)|ProgramData|HOMEDRIVE|HOMEPATH|COMSPEC)$/i;
  for(const [key,value] of Object.entries(source))if(value&&keep.test(key))env[key]=value;
  const path=Object.entries(source).find(([key])=>key.toUpperCase()==='PATH')?.[1]??'';
  const candidates=[...path.split(';'),win32.join(source.USERPROFILE??'','.local','bin'),win32.join(source.APPDATA??'','npm')];
  env.PATH=[...new Set(candidates.map(s=>s.trim().replace(/^"|"$/g,'')).filter(localDrive))].join(';');
  return env;
}

export function findTool(name:string,path:string,exists=existsSync) {
  if(!['claude','codex','agy','gemini'].includes(name))return null;
  const paths=path.split(';').filter(localDrive);
  for(const dir of paths) {
    const exe=win32.join(dir,name+'.exe');
    if(exists(exe))return exe;
  }
  // Never execute a .cmd shim. Only recognize known package layouts.
  const entry=({codex:'@openai/codex/bin/codex.js',claude:'@anthropic-ai/claude-code/cli.js',
                gemini:'@google/gemini-cli/dist/index.js'} as Record<string,string>)[name];
  if(entry && paths.some(d=>exists(win32.join(d,'node.exe')))) {
    for(const d of paths) {
      const module=win32.join(d,'node_modules',entry);
      if(exists(win32.join(d,name+'.cmd')) && exists(module))return module;
    }
  }
  return null;
}

export function windowsCommand(gui:string,cli:string,tool:string,prompt:string,env:Record<string,string>) {
  if(!localDrive(gui) || !localDrive(tool))throw Error('Local installation required');
  return {argv:[gui,'--internal',cli],stdin:prompt,env:{...env,COZY_TOOL:tool,COZY_WORKER:'1'} as Record<string,string>,
    cwd:win32.dirname(gui)};
}

export async function runWorker(command:ReturnType<typeof windowsCommand>, signal:AbortSignal) {
  signal.throwIfAborted();
  const process=Bun.spawn(command.argv,{stdin:new Blob([command.stdin]),stdout:'pipe',stderr:'ignore',
    cwd:command.cwd,env:command.env,windowsHide:true});
  const stop=()=>{try{process.kill();}catch{/* already exited */}};
  signal.addEventListener('abort',stop,{once:true});
  try {
    if(signal.aborted)stop();
    const [code,text]=await Promise.all([process.exited,new Response(process.stdout).text()]);
    signal.throwIfAborted();
    if(code||!text.trim())throw Error('Could not run the selected tool. Check installation and login.');
    return text.trim().slice(0,6000);
  } finally {signal.removeEventListener('abort',stop);if(process.exitCode===null)stop();}
}
