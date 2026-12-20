using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Cozy;

static partial class Dashboard
{
    static bool Only(JsonElement obj,params string[] keys)
    {
        if(obj.ValueKind!=JsonValueKind.Object)return false;
        var seen=new HashSet<string>();
        return obj.EnumerateObject().All(p=>keys.Contains(p.Name)&&seen.Add(p.Name)&&p.Value.ValueKind!=JsonValueKind.Null);
    }
    static int? Number(JsonElement v)=>v.ValueKind==JsonValueKind.Number && v.TryGetInt32(out var n) && n is >=0 and <=1000000000?n:null;
    static string Status(string? value)=>value switch {
        "ok"=>T("정상","Online"),"fail"=>T("장애","Down"),"unknown"=>T("미확인","Unknown"),_=>"—"
    };
    static partial void Widgets(Workspace fs,List<Item> items)
    {
        const string config=".cozy/dashboard.json";
        if(fs.Resolve(config)==null)return;
        var doc=fs.Json(config,32768);
        var used=new HashSet<string>(StringComparer.Ordinal);
        var sources=new Dictionary<string,JsonElement?>();
        var results=new List<Item>();
        try {
            if(doc is not {} root || !Only(root,"version","widgets")||Number(root.GetProperty("version"))!=1 ||
                root.GetProperty("widgets") is not {ValueKind:JsonValueKind.Array} list ||list.GetArrayLength()>16)throw new InvalidDataException();
            foreach(var node in list.EnumerateArray()){
                if(!Only(node,"title","type","source","field","target","direction"))throw new InvalidDataException();
                var title=Value(node,"title")??"";
                var kind=Value(node,"type");
                var source=Value(node,"source")??"";
                var field=Value(node,"field")??"";
                var target=node.TryGetProperty("target",out var raw)?Number(raw):null;
                var direction=Value(node,"direction");
                if(!used.Add(title.Normalize()) || title.Trim()!=title || title.EnumerateRunes().Count() is <1 or >40 ||
                   title.EnumerateRunes().Any(x=>Rune.GetUnicodeCategory(x) is UnicodeCategory.Control or UnicodeCategory.Format) ||
                   title.IndexOfAny(['<','>',':','/','\\'])>=0 || kind is not ("number" or "status") ||
                   !Regex.IsMatch(source,@"\Adata/[A-Za-z][A-Za-z0-9_-]{0,47}\.json\z") ||
                   !Regex.IsMatch(field,@"\A[A-Za-z][A-Za-z0-9_-]{0,47}(\.[A-Za-z][A-Za-z0-9_-]{0,47}){0,4}\z") ||
                   node.TryGetProperty("target",out _) && (target==null||kind!="number") ||
                   node.TryGetProperty("direction",out _) && (direction is not ("above" or "below")||target==null))throw new InvalidDataException();
                if(!sources.TryGetValue(source,out var value))sources[source]=value=fs.Json(".cozy/"+source,65536);
                foreach(var key in field.Split('.'))
                    value=value is {ValueKind:JsonValueKind.Object} obj && obj.TryGetProperty(key,out var next)?next:null;
                string label="—";
                if(kind=="status" && value is {ValueKind:JsonValueKind.String} status)label=Status(status.GetString());
                if(kind=="number" && value is {} number && Number(number) is int n){
                    label=n.ToString("N0");
                    if(target!=null){
                        bool below=direction=="below";
                        bool hit=below?n<=target:n>=target;
                        label+=(hit?"   ✓ ":"   · ")+(below?"≤ ":"≥ ")+target;
                    }
                }
                results.Add(new("custom",title,label));
            }
            items.AddRange(results);
        } catch(Exception e)when(e is InvalidDataException or KeyNotFoundException or InvalidOperationException or ArgumentException){
            items.Add(new("customError",T("위젯 구성을 확인하세요","Check widget configuration"),
                T("제목과 자료 위치를 확인한 다음 새로고침하세요.","Check titles and data sources, then refresh.")));
        }
    }
}
