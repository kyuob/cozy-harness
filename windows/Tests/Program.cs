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
    Expect(data.Items.Single(x=>x.Section=="services" && x.Title=="task").Value!="ok","stale report");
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
    empty.Delete();
    Console.WriteLine("PASS release channel, tag ordering, URL and checksum rejection, installer traversal");
    var day=data.Totals;
    Expect(Dashboard.History([day,day with { Date=day.Date.AddDays(-32) }],day).Length==1,"daily counts");
    var yesterday=day with {Date=day.Date.AddDays(-1)};
    Expect(Dashboard.NeedsSample([null!,yesterday],day.Date),"new local day, ignore corrupt rows");
    var stored=Dashboard.History([null!,yesterday],day);
    var loaded=System.Text.Json.JsonSerializer.Deserialize<Day[]>(System.Text.Json.JsonSerializer.Serialize(stored))!;
    Expect(!Dashboard.NeedsSample(loaded,day.Date.AddHours(12))&&loaded.Length==2,"restart uses persisted samples");
    Expect(Dashboard.NeedsSample(loaded,day.Date.AddDays(1)),"next day is due");
    const long gb=1_000_000_000;
    var low=Dashboard.DiskSpace(55*gb,500*gb);
    Expect(low.Disk==DiskLevel.Low && low.Value.Contains("11%") && low.Value.Contains("GB"),"low disk percentage");
    Expect(Dashboard.DiskSpace(9*gb,40*gb).Disk==DiskLevel.Critical &&
        Dashboard.DiskSpace(40*gb,1000*gb).Disk==DiskLevel.Critical &&
        Dashboard.DiskSpace(20*gb,100*gb).Disk==DiskLevel.Normal,"disk thresholds");
    Console.WriteLine("PASS disk thresholds, daily rollover and history reload");

    Put(".ai-state/goals/dist/goal.json","{\"status\":\"closed\"}");
    Put(".ai-state/goals/other/goal.json","{\"status\":\"active\"}");
    for(int i=0;i<4097;i++)Put($".ai-state/goals/g{i}/goal.json","{\"status\":\"done\"}");
    var large=Dashboard.Scan(dir.FullName);
    Expect(!large.Partial && large.Totals.Done==4098 && large.Items.Any(i=>i.Value=="4098 / 4100"),"large workspace totals");
    Expect(large.Items.Any(i=>i.Title is "종료한 목표" or "Closed goals" && i.Value=="1"),"closed count");
    Put(".ai-state/goals/other/goal.json","{");
    var partial=Dashboard.Scan(dir.FullName);
    Expect(partial.Partial && partial.Totals is {Done:null,Active:1,Projects:1,Changed:0},
        $"skip invalid goals only: {partial.Totals}");
    Expect(partial.DisplayDone==4098 && partial.Items.Any(i=>i.Title is "완료한 목표" or "Completed goals" && i.Value=="4098 / 4099"),
        "partial goal row shows the verified subset");
    Expect(partial.Items.Any(i=>i.Title is "확인한 목표" or "Goals checked" && i.Value=="4099 / 4100"),
        "coverage excludes unread goals");
    Expect(partial.Items.Any(i=>i.Title is "종료한 목표" or "Closed goals" && i.Value=="1"),
        "known closed goals stay visible");
    Console.WriteLine("PASS partial goal count, coverage and closed status on screen");
    var first=Dashboard.History([yesterday],partial.Totals);
    Expect(first.Length==2 && first[1].Done==null && first[1].Active==1,"no fake total");
    var complete=Dashboard.History(first,large.Totals);
    var again=Dashboard.History(complete,partial.Totals with {Active=2});
    Expect(again.Length==2 && again[1] is {Done:4098,Active:2},"repair and preserve same-day samples");
    foreach(int period in new[]{7,14,30}){
        var baseline=day with {Date=day.Date.AddDays(-period),Done=4000};
        var range=Dashboard.History([baseline,yesterday],large.Totals);
        Expect(Dashboard.GoalChange(range,large.Totals,period)==98,"exact goal delta");
        Expect(Dashboard.GoalChange(range,partial.Totals,period)==null &&
               Dashboard.GoalChange([yesterday],large.Totals,period)==null,"skip incomplete or missing data");
    }
    Console.WriteLine("PASS 7/14/30 day comparisons and missing dates");
    Put(".ai-state/goals/other/goal.json","{\"status\":\"active\"}");
    Console.WriteLine("PASS 4,100 goals, closed status and partial history merge");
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
