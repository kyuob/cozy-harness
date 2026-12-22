using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace Cozy;

// Only directories chosen by the user are scanned. Do not follow junctions or fetch cloud placeholders.
sealed class Workspace
{
    public string Root {get;}
    public bool Partial {get;private set;}
    readonly Stopwatch clock=Stopwatch.StartNew();
    const int GoalLimit=65_536;
    readonly bool forGoals;
    int budget;
    long remainingBytes=64L*1024*1024;
    const FileAttributes Skip=FileAttributes.ReparsePoint|FileAttributes.Offline;
    static bool Sensitive(string segment)=>segment.ToLowerInvariant() is
        ".ssh" or ".aws" or ".kube" or ".gnupg" or ".azure" or "appdata" or ".config" or "credentials";
    public Workspace(string path,bool forGoals=false)
    {
        this.forGoals=forGoals;
        budget=forGoals?GoalLimit+4096:3500;
        var absolute=Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        var home=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var volume=Path.GetPathRoot(absolute);
        if(absolute.StartsWith(@"\\") || string.IsNullOrEmpty(volume) || absolute==volume ||
           absolute.Equals(home,StringComparison.OrdinalIgnoreCase) ||
           absolute[volume.Length..].Split(Path.DirectorySeparatorChar).Any(Sensitive))throw new IOException();
        if(OperatingSystem.IsWindows()){
            if(new DriveInfo(volume).DriveType!=DriveType.Fixed || Regex.IsMatch(absolute,@"^[A-Za-z]:\\(?:Windows|Program Files(?: \(x86\))?|ProgramData)(?:\\|$)|^[a-zA-Z]:\\Users$",RegexOptions.IgnoreCase))
                throw new IOException();
        }
        for(var dir=new DirectoryInfo(absolute);dir!=null;dir=dir.Parent)
            if(!dir.Exists || (dir.Attributes&Skip)!=0)throw new IOException();
        Root=absolute;
    }
    internal bool TimeLeft {
        get { if(clock.ElapsedMilliseconds<(forGoals?30000:12000) && budget>0)return true;Partial=true;return false; }
    }
    public string? Resolve(string relative)
    {
        if(!TimeLeft)return null;
        if(relative.Length==0)return Root;
        var path=Root;
        foreach(var part in relative.Split('/')){
            if(part is "" or "." or ".." || part.IndexOfAny(['\\',':','\0'])>=0 || Sensitive(part))return null;
            path=Path.Combine(path,part);
            try { if((File.GetAttributes(path)&Skip)!=0){Partial=true;return null;} }
            catch(FileNotFoundException){return null;}
            catch(DirectoryNotFoundException){return null;}
            catch(Exception ex) when(ex is UnauthorizedAccessException or IOException){Partial=true;return null;}
        }
        return path;
    }
    public static string Join(string parent,string name)=>parent==""?name:parent+"/"+name;

    public IEnumerable<string> Names(string relative,bool folders)
    {
        if(Resolve(relative) is not {} path)return [];
        var names=new List<string>();
        try {
            foreach(var child in Directory.EnumerateFileSystemEntries(path)){
                if(--budget<1 || !TimeLeft || names.Count>=(forGoals?GoalLimit:384)){Partial=true;break;}
                var name=Path.GetFileName(child);
                if(Sensitive(name) || (forGoals ? name.StartsWith('.') :
                    name is "node_modules" or ".git" or "dist" or ".build" or "bin" or "obj" or ".venv"))continue;
                var attr=File.GetAttributes(child);
                if((attr&Skip)!=0){Partial=true;continue;}
                if(attr.HasFlag(FileAttributes.Directory)==folders) names.Add(name);
            }
        } catch(Exception ex) when(ex is UnauthorizedAccessException or IOException){Partial=true;}
        names.Sort(StringComparer.OrdinalIgnoreCase);
        return names;
    }
    public string? Read(string relative,int max=262144)
    {
        if(string.IsNullOrEmpty(relative)||Resolve(relative) is not {} file)return null;
        try {
            using var stream=File.Open(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
            if(OperatingSystem.IsWindows()){
                var actual=new StringBuilder(32768);
                var len=GetFinalPathNameByHandleW(stream.SafeFileHandle,actual,actual.Capacity,0);
                if(len==0 || len>=actual.Capacity || !string.Equals(actual.ToString(),@"\\?\"+file,StringComparison.OrdinalIgnoreCase)
                    || !GetFileInformationByHandle(stream.SafeFileHandle,out var meta) || meta.Links!=1)
                    throw new IOException();
            }
            var length=stream.Length;
            if(length>max || length>remainingBytes)throw new IOException();
            remainingBytes-=length;
            var data=new byte[length];
            stream.ReadExactly(data);
            return new UTF8Encoding(false,true).GetString(data).TrimStart('\uFEFF');
        } catch(Exception ex) when(ex is UnauthorizedAccessException or IOException or DecoderFallbackException) {Partial=true;return null;}
    }
    public JsonElement? Json(string relative,int max=262144)
    {
        var data=Read(relative,max);
        if(data==null)return null;
        try {using var doc=JsonDocument.Parse(data,new JsonDocumentOptions{MaxDepth=20});return doc.RootElement.Clone();}
        catch(JsonException){Partial=true;return null;}
    }
    [StructLayout(LayoutKind.Explicit,Size=52)]
    struct Info{[FieldOffset(40)]public uint Links;}
    [DllImport("kernel32",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern uint GetFinalPathNameByHandleW(SafeFileHandle h,StringBuilder path,int size,uint flags);
    [DllImport("kernel32")]
    static extern bool GetFileInformationByHandle(SafeFileHandle h,out Info info);
}

enum DiskLevel { Normal,Low,Critical }
sealed record Item(string Section,string Title,string Value,DiskLevel Disk=DiskLevel.Normal);
sealed record Day(DateTime Date,int? Projects,int? Changed,int? Active,int? Done);
sealed record Snapshot(List<Item> Items,Day Totals,bool Partial,int? DisplayDone);
static partial class Dashboard
{
    static string T(string ko,string en)=>System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName=="ko"?ko:en;
    internal static Item DiskSpace(long free,long total)
    {
        var percent=(int)Math.Clamp(100.0*free/total,0,100);
        var gb=free/1_000_000_000.0;
        var level=percent<5 || gb<10 ? DiskLevel.Critical : percent<15 || gb<20 ? DiskLevel.Low : DiskLevel.Normal;
        return new("services",T("디스크 여유","Free disk"),$"{percent}% · {gb:F1} GB",level);
    }

    static (int? Display,int? Recorded) CountGoals(string root,List<Item> items)
    {
        // Keep many small JSON files independent of Git traversal and its time limit.
        var goals=new Workspace(root,forGoals:true);
        int done=0,total=0,closed=0;
        bool valid=true;
        var names=goals.Names(".ai-state/goals",true).ToArray();
        bool listingComplete=!goals.Partial;
        foreach(var name in names){
            if(!goals.TimeLeft)break;
            var status=Value(goals.Json(".ai-state/goals/"+name+"/goal.json"),"status");
            if(string.IsNullOrWhiteSpace(status)){valid=false;continue;}
            total++;
            if(status is "complete" or "completed" or "done")done++;
            if(status=="closed")closed++;
        }
        valid &= !goals.Partial;
        int? display=valid || total>0 ? done : null;
        items.Add(new("work",T("완료한 목표","Completed goals"),display.HasValue?$"{done} / {total}":"—"));
        if(!valid)items.Add(new("work",T("확인한 목표","Goals checked"),listingComplete?$"{total} / {names.Length}":total.ToString()));
        if(closed>0)items.Add(new("work",T("종료한 목표","Closed goals"),closed.ToString()));
        return (display,valid?done:null);
    }

    public static Snapshot Scan(string root,string? monitor=null)
    {
        var fs=new Workspace(root);
        var items=new List<Item>();
        int changed=0,repos=0,unknown=0;
        var projects=fs.Names("",true).Where(x=>!x.StartsWith('.')).ToArray();
        int? projectCount=fs.Partial?null:projects.Length;
        foreach(var folder in projects){
            var path=fs.Resolve(folder);
            if(path!=null)items.Add(new("projects",folder,Directory.GetLastWriteTime(path).ToString("yyyy-MM-dd")));
        }
        void Discover(string folder,int depth){
            if(!fs.TimeLeft || repos>=32)return;
            if(fs.Resolve(Workspace.Join(folder,".git")) is {} meta){
                repos++;
                string? summary=null;
                if(Directory.Exists(meta) && fs.Resolve(folder) is {} dir) {
                    summary=Git(fs,folder,dir,out var dirty);
                    if(dirty)changed++;
                }
                if(summary==null)unknown++;
                items.Add(new("git",folder.Length>0?folder:Path.GetFileName(root),summary??T("확인 불가","Unavailable")));
            } else if(depth<3){
                foreach(var sub in fs.Names(folder,true).Where(x=>!x.StartsWith('.')))Discover(Workspace.Join(folder,sub),depth+1);
            }
        }
        Discover("",0);
        int? changedCount=fs.Partial||repos>=32||unknown>0?null:changed;
        var assignments=new Workspace(root);
        int? active=0;
        foreach(var name in assignments.Names(".ai-state/active",false).Where(x=>x.EndsWith(".md")&&x!="README.md")){
            var content=assignments.Read(".ai-state/active/"+name);
            if(content==null)active=null;
            else if(content.Contains("Status: in_progress"))active++;
        }
        if(assignments.Partial)active=null;
        int open=0;
        foreach(var name in new[]{"TODO.md","ROADMAP.md","README.md"})
            if(fs.Read(name) is {} md)open+=Regex.Matches(md,@"(?m)^\s*[-*] \[ \]").Count;
        items.Add(new("work",T("진행 중인 작업 기록","Active assignments"),active?.ToString()??"—"));
        items.Add(new("work",T("남은 체크리스트","Unchecked items"),open.ToString()));
        int skills=0,agents=0;
        var hooks=new HashSet<string>();
        foreach(var p in new[]{".agents",".codex",".claude",".gemini"}){
            skills+=fs.Names(p+"/skills",true).Count(x=>fs.Resolve(p+"/skills/"+x+"/SKILL.md")!=null);
            agents+=fs.Names(p+"/agents",false).Count(x=>x.EndsWith(".md")||x.EndsWith(".toml"));
            foreach(var config in new[]{"/settings.json","/hooks.json"})
                if(fs.Json(p+config) is {ValueKind:JsonValueKind.Object} doc && doc.TryGetProperty("hooks",out var h) && h.ValueKind==JsonValueKind.Object)
                    foreach(var prop in h.EnumerateObject())hooks.Add(prop.Name);
        }
        var rules=new[]{"AGENTS.md","CLAUDE.md","GEMINI.md"}.Count(x=>fs.Resolve(x)!=null);
        items.Add(new("harness",T("스킬","Skills"),skills.ToString()));
        items.Add(new("harness",T("에이전트","Agents"),agents.ToString()));
        items.Add(new("harness",T("규칙 파일","Rule files"),rules.ToString()));
        items.Add(new("harness",T("훅 유형","Hook types"),hooks.Count.ToString()));
        JsonElement? services=null;
        try{
            var drive=new DriveInfo(Path.GetPathRoot(fs.Root)!);
            if(drive.TotalSize>0)items.Add(DiskSpace(drive.AvailableFreeSpace,drive.TotalSize));
        }catch(Exception ex)when(ex is IOException or UnauthorizedAccessException){/* Optional volume information. */}
        if(monitor==null)services=fs.Json(".cozy/data/services.json");
        else if(Path.GetExtension(monitor).Equals(".json",StringComparison.OrdinalIgnoreCase))
            try{services=new Workspace(Path.GetDirectoryName(monitor)!).Json(Path.GetFileName(monitor));}
            catch(Exception ex)when(ex is IOException or UnauthorizedAccessException or ArgumentException){services=null;}
        if(monitor!=null && services==null)items.Add(new("services",T("보고서","Report"),T("확인 불가","Unavailable")));
        if(services is {ValueKind:JsonValueKind.Object} obj && obj.TryGetProperty("services",out var list) && list.ValueKind==JsonValueKind.Object) {
            var now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            bool fresh=obj.TryGetProperty("last_run",out var last) && last.ValueKind==JsonValueKind.Number &&
                last.TryGetDouble(out var timestamp) && timestamp<=now+60 && timestamp>=now-1800;
            foreach(var s in list.EnumerateObject().Take(64)){
                if(s.Name=="disk")continue;
                var state=Value(s.Value,"status");
                items.Add(new("services",Value(s.Value,"name")??s.Name,fresh&&state!=null?state:T("상태 미확인","Unknown")));
            }
        }
        Widgets(fs,items);
        var goals=CountGoals(root,items);
        return new(items,new(DateTime.Today,projectCount,changedCount,active,goals.Recorded),
            fs.Partial||changedCount==null||active==null||goals.Recorded==null,goals.Display);
    }
    static partial void Widgets(Workspace fs,List<Item> items);
    static string? Value(JsonElement? obj,string key)=>obj is {ValueKind:JsonValueKind.Object} x &&
        x.TryGetProperty(key,out var value)&&value.ValueKind==JsonValueKind.String ? value.GetString() : null;
    public static bool NeedsSample(Day[] records,DateTime date)=>!records.Any(d=>d?.Date==date.Date);
    public static int? GoalChange(Day[] records,Day today,int days)
    {
        // A missing date is a gap, not a zero or a request for the nearest sample.
        var baseline=records.LastOrDefault(d=>d?.Date==today.Date.AddDays(-days));
        return today.Done-baseline?.Done;
    }
    public static Day[] History(Day[] records,Day today)
    {
        var old=records.LastOrDefault(d=>d?.Date==today.Date);
        var merged=new Day(today.Date,today.Projects??old?.Projects,today.Changed??old?.Changed,
                           today.Active??old?.Active,today.Done??old?.Done);
        var keep=records.Where(d=>d!=null && d.Date<today.Date && d.Date>today.Date.AddDays(-31));
        if(merged is {Projects:not null} or {Changed:not null} or {Active:not null} or {Done:not null})
            keep=keep.Append(merged);
        return keep.OrderBy(d=>d.Date).ToArray();
    }

    static async System.Threading.Tasks.Task<string> ReadStatus(StreamReader stream)
    {
        var buf=new char[8192];var lines=new StringBuilder();
        int count;
        while((count=await stream.ReadAsync(buf))>0){
            if(lines.Length+count>524288)return "";
            lines.Append(buf,0,count);
        }
        return lines.ToString();
    }
    static string? Git(Workspace fs,string folder,string path,out bool dirty)
    {
        dirty=false;
        var meta=Workspace.Join(folder,".git/");
        var config=fs.Read(meta+"config",65536);
        if(config==null || Regex.IsMatch(config,@"(?im)^\s*(\[\s*(filter|include|includeif|extensions)\b|(fsmonitor|hookspath|worktree|attributesfile|command)\s*=)") ||
           fs.Resolve(meta+"HEAD")==null || fs.Resolve(meta+"objects")==null || fs.Resolve(meta+"refs")==null ||
           new[]{"commondir","config.worktree","objects/info/alternates","objects/info/http-alternates"}.Any(n=>File.Exists(Path.Combine(path,".git",n))))return null;
        string? git=OperatingSystem.IsWindows()?new[]{Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs")}
            .Select(dir=>Path.Combine(dir,"Git","cmd","git.exe")).FirstOrDefault(File.Exists):"/usr/bin/git";
        if(git==null)return null;
        var info=new ProcessStartInfo(git){UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true};
        foreach(var k in info.Environment.Keys.Where(k=>k.StartsWith("GIT_",StringComparison.OrdinalIgnoreCase)).ToList())info.Environment.Remove(k);
        var empty=OperatingSystem.IsWindows()?"NUL":"/dev/null";
        info.Environment["GIT_CONFIG_GLOBAL"]=empty;
        foreach(var key in new[]{"GIT_CONFIG_NOSYSTEM","GIT_NO_LAZY_FETCH","GIT_ATTR_NOSYSTEM"})info.Environment[key]="1";
        info.Environment["GIT_ALLOW_PROTOCOL"]="";info.Environment["GIT_TERMINAL_PROMPT"]="0";
        foreach(var arg in new[]{"--no-optional-locks","--no-pager","-c","core.fsmonitor=false","-c","core.hooksPath="+empty,
            "-C",path,"--git-dir=.git","--work-tree=.","status","--porcelain=v2","--branch","--ignore-submodules=all","--untracked-files=normal"})info.ArgumentList.Add(arg);
        try{
            using var child=Process.Start(info)!;
            child.StandardInput.Close();child.BeginErrorReadLine();
            var output=ReadStatus(child.StandardOutput);
            if(!child.WaitForExit(2200)){child.Kill(true);return null;}
            if(child.ExitCode!=0||!output.Wait(500))return null;
            var lines=output.Result.Split('\n',StringSplitOptions.RemoveEmptyEntries);
            var branch=lines.FirstOrDefault(s=>s.StartsWith("# branch.head "))?[14..].Trim();
            var counts=Regex.Match(output.Result,@"# branch.ab \+(\d+) -(\d+)");
            dirty=lines.Any(s=>!s.StartsWith('#'));
            return branch==null?null:branch+(dirty?"  ●":"  ✓")+(counts.Success?$"   ↑{counts.Groups[1]} ↓{counts.Groups[2]}":"");
        }catch(Exception e)when(e is IOException or InvalidOperationException or System.ComponentModel.Win32Exception){return null;}
    }
}
