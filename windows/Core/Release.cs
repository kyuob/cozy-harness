using System;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Cozy;

sealed record Release(Version Version,Uri Url,long Size,string Digest)
{
    public const string Repo="https://github.com/kyuob/cozy-harness/releases";
    public static Release? Latest(string data)
    {
        using var doc=JsonDocument.Parse(data,new JsonDocumentOptions{MaxDepth=24});
        Release? best=null;
        foreach(var release in doc.RootElement.EnumerateArray()){
            if(release.GetProperty("draft").GetBoolean()||release.GetProperty("prerelease").GetBoolean())continue;
            var tag=release.GetProperty("tag_name").GetString()??"";
            if(!Regex.IsMatch(tag,@"\Awin-v(0|[1-9][0-9]{0,3})(\.(0|[1-9][0-9]{0,3})){2}\z"))continue;
            var next=Version.Parse(tag[5..]);
            if(best!=null&&next<=best.Version)continue;
            var expected=$"CozyHarness-{next}-windows-x64-Setup.exe";
            foreach(var asset in release.GetProperty("assets").EnumerateArray()){
                if(asset.GetProperty("name").GetString()!=expected||asset.GetProperty("state").GetString()!="uploaded")continue;
                var url=asset.GetProperty("browser_download_url").GetString();
                if(url!=$"{Repo}/download/{tag}/{expected}")continue;
                if(!asset.TryGetProperty("digest",out var hash)||hash.ValueKind!=JsonValueKind.String)continue;
                var digest=hash.GetString()!;
                var size=asset.GetProperty("size").GetInt64();
                if(size is >0 and <=512000000 && Regex.IsMatch(digest,@"\Asha256:[0-9a-f]{64}\z"))
                    best=new Release(next,new Uri(url),size,digest[7..]);
            }
        }
        return best;
    }
    public bool NewerThan(string current)
    {
        var stable=Version.Parse(current.Split('-')[0]);
        return Version>stable || Version==stable && current.Contains('-');
    }
}
