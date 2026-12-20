using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using Cozy;

var root=Path.GetFullPath("windows/out");
var app=Path.Combine(root,"app");
var zip=Path.Combine(root,"CozyHarness.zip");
var test=Path.Combine(root,"check-"+Guid.NewGuid());
Directory.CreateDirectory(test);
try{
    var paths=Directory.GetFiles(app,"*",SearchOption.AllDirectories).OrderBy(x=>x,StringComparer.Ordinal).ToList();
    if(paths.Select(x=>Path.GetExtension(x).ToLowerInvariant()).Any(x=>x is ".pdb" or ".log" or ".key" or ".pfx" or ".jsonl" or ".map"))throw new InvalidDataException();
    using(var bundle=new ZipArchive(File.Create(zip),ZipArchiveMode.Create)){
        foreach(var file in paths){
            var name=Path.GetRelativePath(app,file).Replace('\\','/');
            var entry=bundle.CreateEntry(name,CompressionLevel.Optimal);
            entry.LastWriteTime=new DateTimeOffset(2026,12,20,0,0,0,TimeSpan.Zero);
            using var output=entry.Open(); using var input=File.OpenRead(file);input.CopyTo(output);
        }
    }
    using var unpack=File.OpenRead(zip);
    Payload.Unpack(unpack,test);
    foreach(var file in paths){
        using var a=File.OpenRead(file);using var b=File.OpenRead(Path.Combine(test,Path.GetRelativePath(app,file)));
        if(!SHA256.HashData(a).SequenceEqual(SHA256.HashData(b)))throw new InvalidDataException();
    }
    Console.WriteLine("PASS extracted package matches all "+paths.Count+" files");
} finally { Directory.Delete(test,true); }
