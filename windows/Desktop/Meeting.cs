using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using Microsoft.Win32;

namespace Cozy;

// Private, redirected child of the authenticated desktop service. Never invoke cmd or PowerShell.
static class Meeting
{
    internal static readonly string[] Inherited = ["SystemRoot","WINDIR","USERPROFILE","LOCALAPPDATA","APPDATA",
        "TEMP","TMP","PATH","PATHEXT","ProgramFiles","ProgramFiles(x86)","ProgramData","HOMEDRIVE","HOMEPATH","COMSPEC"];

    public static int Run(string role)
    {
        if(!Console.IsOutputRedirected || Environment.GetEnvironmentVariable("COZY_WORKER")!="1")return 2;
        try {
            Console.OutputEncoding=new UTF8Encoding(false);
            if(role=="folder"){
                var dialog=new OpenFolderDialog{Title=Text.Pick("회의에 사용할 프로젝트 선택","Choose a project for the meeting")};
                if(dialog.ShowDialog()!=true)return 1;
                var path=Path.GetFullPath(dialog.FolderName);
                if(path.StartsWith(@"\\") || string.Equals(Path.GetPathRoot(path),path,StringComparison.OrdinalIgnoreCase)
                    || string.Equals(path,Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),StringComparison.OrdinalIgnoreCase))return 2;
                Console.Write(path);return 0;
            }
            if(!Console.IsInputRedirected)return 2;
            var pathToTool=Environment.GetEnvironmentVariable("COZY_TOOL")??"";
            if(!Path.IsPathFullyQualified(pathToTool) || pathToTool.StartsWith(@"\\") || !File.Exists(pathToTool))return 2;
            string? module=null;
            if(!Path.GetFileName(pathToTool).Equals(role+".exe",StringComparison.OrdinalIgnoreCase)) {
                var suffix=role switch {
                    "codex"=>@"\node_modules\@openai\codex\bin\codex.js",
                    "claude"=>@"\node_modules\@anthropic-ai\claude-code\cli.js",
                    "gemini"=>@"\node_modules\@google\gemini-cli\dist\index.js",
                    _=>throw new ArgumentException()
                };
                if(!pathToTool.EndsWith(suffix,StringComparison.OrdinalIgnoreCase))return 2;
                module=pathToTool;
                pathToTool=(Environment.GetEnvironmentVariable("PATH")??"").Split(';')
                    .Select(p=>Path.Combine(p,"node.exe")).First(File.Exists);
            }
            var input=new StreamReader(Console.OpenStandardInput(),Encoding.UTF8).ReadToEnd();
            if(input.Length is 0 or > 100000)return 2;
            string[] options=role switch {
                "codex"=>["exec","--skip-git-repo-check","--sandbox","read-only","-"],
                "claude"=>["-p","--tools",""],
                "agy" when input.Length<14500=>["--disable-slash-commands","-p",input],
                "gemini"=>["-p","Answer the request supplied on stdin."],
                _=>throw new ArgumentException()
            };
            // The helper joins a nested job before it creates any children. Terminating it closes
            // the only job handle and stops the CLI and its descendants, including on cancellation.
            Server.AttachWorker();
            var scratch=Directory.CreateTempSubdirectory("CozyMeeting-");
            try {
                var start=new ProcessStartInfo(pathToTool){UseShellExecute=false,CreateNoWindow=true,
                    WorkingDirectory=scratch.FullName,RedirectStandardInput=true,RedirectStandardOutput=true,
                    RedirectStandardError=true,StandardInputEncoding=new UTF8Encoding(false),StandardOutputEncoding=Encoding.UTF8};
                if(module!=null)start.ArgumentList.Add(module);
                foreach(var arg in options) start.ArgumentList.Add(arg);
                start.Environment.Clear();
                foreach(var key in Inherited)
                    if(Environment.GetEnvironmentVariable(key) is string value)start.Environment[key]=value;
                using var child=Process.Start(start)!;
                child.BeginErrorReadLine();
                var result=Copy(child.StandardOutput);
                if(role!="agy")child.StandardInput.Write(input);
                child.StandardInput.Close();
                child.WaitForExit();
                return result.GetAwaiter().GetResult() ? child.ExitCode : 3;
            } finally {try{scratch.Delete(false);}catch(IOException){}}
        } catch {return 1;}
    }
    static async System.Threading.Tasks.Task<bool> Copy(StreamReader stream)
    {
        var buffer=new char[4096];int total=0,read;
        while((read=await stream.ReadAsync(buffer))>0){
            total+=read;
            if(total<=65536)await Console.Out.WriteAsync(buffer,0,read);
        }
        return total<=65536;
    }
}
