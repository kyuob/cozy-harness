using System;
using System.IO;
using System.Linq;
using Cozy;
var dir=Directory.CreateDirectory(Path.Combine(Environment.CurrentDirectory,"windows","out","Cozy QA 한글 "+Guid.NewGuid()));
void Expect(bool ok,string what){if(!ok)throw new Exception(what);}
void Put(string path,string value){
    var file=Path.Combine(dir.FullName,path);
    Directory.CreateDirectory(Path.GetDirectoryName(file)!);
    File.WriteAllText(file,value);
}
try {
    Put("books/notes.md","hello");
    Put(".ai-state/active/one.md","- Status: in_progress");
    Put(".ai-state/goals/goal/goal.json","{\"status\":\"complete\"}");
    Put(".agents/skills/test/SKILL.md","check");
    Put(".cozy/data/services.json","{\"last_run\":300,\"services\":{\"task\":{\"status\":\"ok\"}}}");
    var data=Dashboard.Scan(dir.FullName);
    Expect(!data.Partial && data.Totals is {Active:1,Done:1,Projects:1},"counts");
    Expect(data.Items.Single(x=>x.Section=="services").Value!="ok","stale report");
    var fs=new Workspace(dir.FullName);
    Expect(fs.Read("../oops")==null&&fs.Read("books/notes.md",2)==null,"read constraints");
    var refs=Path.Combine("skills","cozy-dashboard-builder","references");
    var layout=File.ReadAllText(Path.Combine(refs,"layout.json"));
    Put(".cozy/dashboard.json",layout);
    Put(".cozy/data/metrics.json",File.ReadAllText(Path.Combine(refs,"metrics.json")));
    var result=Dashboard.Scan(dir.FullName).Items.Where(x=>x.Section=="custom").ToList();
    Expect(result.Count==3 && result[0].Value.Contains('✓')&& result[1].Value.Contains('≤'),"example widgets");
    foreach(var bad in new[]{layout.Replace("data/metrics.json","../data/a.json"),layout.Replace("Passing suites","Preview"),
        layout.Replace("Passing suites","<html>"),layout.Replace("\"number\"","\"run\""),layout.Replace("\"version\"","\"version\":1,\"version\"")}) {
        Put(".cozy/dashboard.json",bad);
        Expect(Dashboard.Scan(dir.FullName).Items.Any(i=>i.Section=="customError"),"invalid layout");
    }
    Put(".cozy/dashboard.json",layout);
    Console.WriteLine("PASS shared widget examples and invalid layouts");
    var name="CozyHarness-1.2.0-windows-x64-Setup.exe";
    var feed=System.Text.Json.JsonSerializer.Serialize(new[]{new {tag_name="win-v1.2.0",draft=false,prerelease=false,
        assets=new[]{new {name,state="uploaded",digest="sha256:"+new string('a',64),size=10000,
            browser_download_url=Release.Repo+"/download/win-v1.2.0/"+name}}}});
    var candidate=Release.Latest(feed);
    Expect(candidate!=null&&candidate.NewerThan("1.2.0-preview.1")&&!candidate.NewerThan("1.2.0"),"release ordering");
    foreach(var bad in new[]{feed.Replace("win-v","v"),feed.Replace("github.com","example.com"),
        feed.Replace("sha256:","bad:"),feed.Replace("false","true"),feed.Replace("10000","0")})
        Expect(Release.Latest(bad)==null,"bad release");
    using var zip=new MemoryStream();
    using(var archive=new System.IO.Compression.ZipArchive(zip,System.IO.Compression.ZipArchiveMode.Create,true))
        archive.CreateEntry("../outside");
    zip.Position=0;
    var empty=Directory.CreateDirectory(Path.Combine(dir.FullName,"empty"));
    try {Payload.Unpack(zip,empty.FullName);throw new Exception("traversal accepted");} catch(InvalidDataException){}
    Expect(!File.Exists(Path.Combine(dir.FullName,"outside")),"outside file");
    Console.WriteLine("PASS release channel, tag ordering, URL and checksum rejection, installer traversal");
    var day=data.Totals;
    Expect(Dashboard.History([day,day with { Date=day.Date.AddDays(-32) }],day).Length==1,"daily counts");
    Put("books/.git/config","[include]\npath = unknown");
    var git=Dashboard.Scan(dir.FullName);
    Expect(git.Totals.Changed==null&&git.Items.Any(x=>x.Section=="git"),"untrusted repository excluded");
    if(!OperatingSystem.IsWindows()){
        Directory.CreateSymbolicLink(Path.Combine(dir.FullName,"redirect"),Path.GetTempPath());
        Expect(fs.Resolve("redirect")==null,"redirect");
        Directory.Delete(Path.Combine(dir.FullName,"redirect"));
    }
    Console.WriteLine("PASS dashboard, stale report, read limits, exclusions and history");
} finally {dir.Delete(true);}
