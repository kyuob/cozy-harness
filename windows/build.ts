import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, cpSync, existsSync, copyFileSync } from 'node:fs';

const root = resolve(import.meta.dir, '..');
const version=readFileSync(join(import.meta.dir,'Directory.Build.props'),'utf8').match(/<Version>([\w.-]+)<\/Version>/)?.[1];
if(!version) throw Error('missing version');
const folder = join(import.meta.dir, 'out', 'app');
if(existsSync(folder))throw Error('Use a clean build tree or move windows/out/app aside first');
const assets = join(folder, 'assets');
const pub = join(assets, 'public');
mkdirSync(pub, { recursive: true });
function run(...cmd: string[]) {
  const { exitCode } = Bun.spawnSync(cmd, { cwd:root, stdout:'inherit', stderr:'inherit' });
  if (exitCode) throw Error('Build failed: ' + cmd[0]);
}

const skill='cozy-dashboard-builder';
const skillFiles=['SKILL.md','agents/openai.yaml','references/layout.json','references/metrics.json','references/schema.json'];
for(const file of skillFiles){
  const input=join(root,'skills',skill,file), output=join(assets,skill,file);
  mkdirSync(join(output,'..'),{recursive:true});
  const source=readFileSync(input,'utf8');
  if(file==='SKILL.md'&&!source.includes('Cozy Harness 1.1 Mac'))throw Error('Review the widget instructions');
  writeFileSync(output,source.replaceAll('Cozy Harness 1.1 Mac','Cozy Harness Windows').replaceAll('on Mac','on Windows').replaceAll('Mac workspace','Windows workspace'));
}
const web = await Bun.build({
  entrypoints:[join(root,'src/client/main.ts')], target:'browser', outdir:pub, minify:true, naming:'[name].[ext]'
});
if (!web.success) throw new AggregateError(web.logs);
for (const file of ['index.html','style.css']) copyFileSync(join(root,file), join(pub,file));
cpSync(join(root,'themes'), join(assets,'themes'), {recursive:true,filter:p=>!/(?:^|[/\\])\./.test(p.slice(root.length))});
run(process.execPath, 'build','--compile','--no-compile-autoload-bunfig','--no-compile-autoload-dotenv','--target=bun-windows-x64','--minify',
    ...(process.platform==='win32'?['--windows-title=Cozy Harness','--windows-publisher=kyuob','--windows-icon=windows/Desktop/Cozy.ico',
    '--windows-version='+version.split('-')[0]+'.0']:[]),
    'windows/service.ts','--outfile',join(folder,'CozyService.exe'));
run('dotnet','publish','windows/Desktop/CozyHarness.csproj','-c','Release','-r','win-x64','--self-contained','-o',folder);
for (const file of ['CozyService.exe','CozyHarness.exe','WebView2Loader.dll','assets/public/main.js',...skillFiles.map(f=>join('assets',skill,f))])
  if (!existsSync(join(folder,file))) throw Error('Missing ' + file);
// Keep the exact license files from the packages that were resolved for this build.
const licenses=join(folder,'licenses');
mkdirSync(licenses);
for(const [file,dest] of [['LICENSE','CozyHarness.txt'],['mac/Bun-LICENSE.md','Bun.md'],['node_modules/three/LICENSE','Three.txt']])
  copyFileSync(join(root,file),join(licenses,dest));
const nuget=JSON.parse(readFileSync(join(import.meta.dir,'Desktop','obj','project.assets.json'),'utf8'));
const deps=JSON.parse(readFileSync(join(folder,'CozyHarness.deps.json'),'utf8'));
function notices(id:string,files:string[]) {
  const key=Object.keys(deps.libraries).find(k=>k.startsWith(id+'/'));
  if(!key)throw Error('missing runtime package '+id);
  const path=key.replace(/^runtimepack\./,'').toLowerCase();
  for(const file of files) {
    const input=Object.keys(nuget.packageFolders).map(dir=>join(dir,path,file)).find(p=>existsSync(p));
    if(!input)throw Error('missing '+path+'/'+file);
    copyFileSync(input,join(licenses,id+'-'+file));
  }
}
notices('Microsoft.Web.WebView2',['LICENSE.txt','NOTICE.txt']);
notices('runtimepack.Microsoft.NETCore.App.Runtime.win-x64',['LICENSE.TXT','THIRD-PARTY-NOTICES.TXT']);
notices('runtimepack.Microsoft.WindowsDesktop.App.Runtime.win-x64',['LICENSE']);
console.log('Windows desktop staged in windows/out/app');
