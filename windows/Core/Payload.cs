using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;

namespace Cozy;

static class Payload
{
    public static void Unpack(Stream stream,string empty)
    {
        if(Directory.EnumerateFileSystemEntries(empty).Any())throw new InvalidDataException();
        using var zip=new ZipArchive(stream,ZipArchiveMode.Read);
        var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        long remaining=650L*1024*1024;
        foreach(var entry in zip.Entries) {
            var name=entry.FullName;
            if(names.Count>=2000 || !names.Add(name) || name.Length>230 ||
               name.Split('/').Any(p=>p is "" or "." or ".." || p.EndsWith('.') || p.EndsWith(' ') || p.IndexOfAny(['\\',':','\0'])>=0) ||
               (remaining-=entry.Length)<0) throw new InvalidDataException();
            var dest=Path.Combine(empty,name);
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            using var src=entry.Open();
            using var output=new FileStream(dest,FileMode.CreateNew,FileAccess.Write,FileShare.None);
            src.CopyTo(output);
            if(output.Length!=entry.Length)throw new InvalidDataException();
        }
        foreach(var required in new[]{"CozyHarness.exe","CozyHarness.dll","CozyService.exe","WebView2Loader.dll","assets/public/main.js"})
            if(!names.Contains(required))throw new InvalidDataException();
    }
}
