import {test,expect} from 'bun:test';
import {workerEnvironment,findTool,windowsCommand,runWorker} from '../src/server/windows.ts';

test('drive letters, spaced paths, npm entry, no shell shims or inherited keys',()=>{
  const env=workerEnvironment({USERPROFILE:'C:\\Users\\테스트',Path:'C:\\Program Files\\nodejs;.;D:\\Tools;\\\\host\\share',COZY_APP_ACCESS:'private',TOKEN:'no'});
  expect(env.PATH.split(';')).toEqual(['C:\\Program Files\\nodejs','D:\\Tools','C:\\Users\\테스트\\.local\\bin']);
  expect(env.COZY_APP_ACCESS).toBeUndefined();
  expect(env.TOKEN).toBeUndefined();
  const filesSet=new Set(['D:\\Tools\\claude.exe','D:\\Tools\\codex.cmd','C:\\Program Files\\nodejs\\node.exe']);
  const files=(s:string|number|URL|Buffer)=>filesSet.has(String(s));
  expect(findTool('claude',env.PATH,files)).toBe('D:\\Tools\\claude.exe');
  expect(findTool('codex',env.PATH,files)).toBeNull();
  const entry='D:\\Tools\\node_modules\\@openai\\codex\\bin\\codex.js';filesSet.add(entry);
  expect(findTool('codex',env.PATH,files)).toBe(entry);
  const job=windowsCommand('C:\\App\\CozyHarness.exe','codex',entry,'테스트 & | 입력',env);
  expect(job.argv).toEqual(['C:\\App\\CozyHarness.exe','--internal','codex']);
  expect(job.stdin).toBe('테스트 & | 입력');
});

test('mock worker can respond and be cancelled without an agent account',async()=>{
  const fixture={argv:[process.execPath,'-e','console.log(await Bun.stdin.text())'],stdin:'완료',cwd:process.cwd(),env:{}};
  expect(await runWorker(fixture,new AbortController().signal)).toBe('완료');
  fixture.argv=[process.execPath,'-e','await Bun.sleep(15000)'];
  const controller=new AbortController();
  const job=runWorker(fixture,controller.signal);
  setTimeout(()=>controller.abort(),100);
  expect(job).rejects.toThrow();
  await job.catch(()=>{});
},3000);
