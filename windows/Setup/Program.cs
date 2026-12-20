using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32;

namespace Cozy;

static class Setup
{
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr parent,string text,string title,uint flags);
    static int Show(string ko,string en,uint flags=0)=>MessageBoxW(IntPtr.Zero,
        System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName=="ko"?ko:en,"Cozy Harness",flags);
    static string Link=>Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"Cozy Harness.lnk");

    static string? Existing()
    {
        if(!File.Exists(Link))return null;
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true)!)!;
        return (string)shell.CreateShortcut(Link).TargetPath;
    }
    static string Shortcut(string exe)
    {
        var tmp=Path.Combine(Path.GetDirectoryName(Link)!,"Cozy-"+Guid.NewGuid()+".lnk");
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true)!)!;
        dynamic item=shell.CreateShortcut(tmp);
        item.TargetPath=exe;item.WorkingDirectory=Path.GetDirectoryName(exe);item.IconLocation=exe+",0";
        item.Save();
        return tmp;
    }
    [STAThread]
    public static int Main(string[] args)
    {
        if(args is ["--check-package"]){
            var temp=Directory.CreateTempSubdirectory("CozyPackage-");
            try{
                using var embedded=typeof(Setup).Assembly.GetManifestResourceStream("CozyPayload")!;
                Payload.Unpack(embedded,temp.FullName);
                return File.Exists(Path.Combine(temp.FullName,"licenses","CozyHarness.txt"))?0:2;
            }catch{return 3;}
            finally{temp.Delete(true);}
        }
        var local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var parent=Path.Combine(local,"Programs","CozyHarness");
        var version=typeof(Setup).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion;
        var automatic=args.Length==2&&args[0]=="--after"&&int.TryParse(args[1],out _);
        try {
            using var setupLock=new Mutex(true,@"Local\CozyHarness.Setup",out var first);
            if(!first)return 1;
            if(automatic){
                try{using var prev=Process.GetProcessById(int.Parse(args[1]));if(!prev.WaitForExit(30000))return 1;}
                catch(ArgumentException){}
            }
            using var running=new Mutex(true,@"Local\CozyHarness.Desktop",out var available);
            if(!available){Show("트레이 메뉴에서 앱을 먼저 종료하세요.","Please quit the app from the tray first.");return 1;}
            var prior=Existing();
            if(prior!=null && (!prior.StartsWith(parent+"\\",StringComparison.OrdinalIgnoreCase) ||
                !Path.GetFileName(prior).Equals("CozyHarness.exe",StringComparison.OrdinalIgnoreCase)))throw new IOException();
            if(!automatic && Show($"Cozy Harness {version}을 이 사용자 계정에 설치하고 시작 메뉴에 추가할까요?\n\n{parent}\n\n이전 버전과 사용자 기록은 유지돼요.",
                $"Install Cozy Harness {version} for this user and add a Start menu shortcut?\n\n{parent}\n\nPrevious versions and user data are preserved.",0x24)!=6)return 0;
            Directory.CreateDirectory(parent);
            var stage=Path.Combine(parent,".stage-"+Guid.NewGuid().ToString("N"));
            var target=Path.Combine(parent,version+"-"+Guid.NewGuid().ToString("N")[..8]);
            Directory.CreateDirectory(stage);
            var moved=false;
            var linked=false;
            string? shortcut=null;
            try{
                using var stream=typeof(Setup).Assembly.GetManifestResourceStream("CozyPayload")!;
                Payload.Unpack(stream,stage);
                var exe=Path.Combine(stage,"CozyHarness.exe");
                var check=new ProcessStartInfo(exe){UseShellExecute=false,WorkingDirectory=stage};
                check.ArgumentList.Add("--verify-install");
                using var test=Process.Start(check)!;
                if(!test.WaitForExit(20000)){test.Kill(true);throw new IOException();}
                if(test.ExitCode==8){Show("Microsoft Edge WebView2 런타임 설치 후 다시 시도해 주세요.","Install the Microsoft Edge WebView2 Runtime and try again.");return 8;}
                if(test.ExitCode!=0)throw new IOException();
                Directory.Move(stage,target);
                moved=true;
                var installed=Path.Combine(target,"CozyHarness.exe");
                Directory.CreateDirectory(Path.GetDirectoryName(Link)!);
                shortcut=Shortcut(installed);
                if(prior!=null)File.Copy(Link,Path.Combine(parent,"Previous.lnk"),true);
                File.Move(shortcut,Link,true);
                linked=true;
                if(prior!=null)try{
                    using var key=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run",true);
                    if((key?.GetValue("CozyHarness") as string)=="\""+prior+"\"")key.SetValue("CozyHarness","\""+installed+"\"");
                }catch{Show("로그인 시 열기 설정을 다시 확인해 주세요.","Check your open at sign-in preference.");}
            }finally{
                if(!linked){
                    if(shortcut!=null)try{File.Delete(shortcut);}catch(IOException){}catch(UnauthorizedAccessException){}
                    var unused=moved?target:stage;
                    try{Directory.Delete(unused,true);}catch(IOException){}catch(UnauthorizedAccessException){}
                }
            }
            if(!automatic)Show("설치했어요. 시작 메뉴에서 Cozy Harness를 여세요.","Installed. Open Cozy Harness in the Start menu.");
            return 0;
        }catch{Show("설치하지 못했어요. 디스크 공간과 설치 권한을 확인하세요.","Could not install. Check disk space and permissions.");return 1;}
    }
}
