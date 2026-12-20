using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using static Cozy.Text;

namespace Cozy;

sealed partial class Shell
{
    static bool Installed(string[] names)
    {
        var home=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var paths=(Environment.GetEnvironmentVariable("PATH")??"").Split(Path.PathSeparator)
            .Append(Path.Combine(home,".local","bin"))
            .Append(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"npm"));
        foreach(var dir in paths.Select(x=>x.Trim().Trim('"')).Where(Path.IsPathFullyQualified)) {
            if(dir.StartsWith(@"\\",StringComparison.Ordinal))continue;
            foreach(var name in names)
                if(File.Exists(Path.Combine(dir,name+".exe")) || File.Exists(Path.Combine(dir,name+".cmd")))return true;
        }
        return false;
    }
    void Connections()
    {
        Restore();
        var panel=new StackPanel{Margin=new Thickness(26)};
        var window=new Window{Owner=this,Background=Ink,Content=Scroll(panel),Width=505,Height=555,
            Title=Pick("도구 연결","Connect tools"),WindowStartupLocation=WindowStartupLocation.CenterOwner};
        panel.Children.Add(Label(Pick("작업 기록을 읽을 도구","Choose local histories"),21));
        panel.Children.Add(Label(Pick("최근 요청과 완료 내용을 카드로 만들어 이 PC에 저장해요. 연결을 끊어도 기존 카드는 남아요. 도구 감지는 로그인이나 사용량을 확인하지 않아요.",
            "Recent requests and results are saved as cards on this PC. Disconnecting keeps old cards. Detection does not verify login or quota."),14,Muted));
        var selected=new HashSet<string>(prefs.Selection.Split(','));
        foreach(var (id,label,names) in new (string,string,string[])[]{
            ("codex","Codex",["codex"]),("claude","Claude Code",["claude"]),
            ("agy","Antigravity / Gemini",["agy","gemini"])}) {
            var found=Installed(names);
            panel.Children.Add(Option(label+"   ·   "+(found?Pick("설치 감지","Tool detected"):Pick("기록만 연결","History only")),
                selected.Contains(id),v=>{if(v)selected.Add(id);else selected.Remove(id);}));
        }
        panel.Children.Add(Label(Pick("아무것도 선택하지 않으면 데모만 실행해요. 실제 AI 회의는 내용을 확인하고 승인한 경우에만 시작해요.",
            "Leave all tools unchecked for demo only. Live meetings require a preview and confirmation."),14,Muted));
        panel.Children.Add(Label(Pick("WSL 배포판 이름 (선택)","WSL distribution name (optional)"),16));
        var wsl=new TextBox{Text=prefs.Wsl??"",MaxLength=64,Padding=new Thickness(6),FontSize=15};
        panel.Children.Add(wsl);
        panel.Children.Add(Label(Pick("비워 두면 Windows만 사용해요. Ubuntu처럼 이름을 넣으면 해당 배포판을 시작하고 Python 3으로 선택한 도구의 최근 기록도 읽어요. 회의는 Windows에서만 실행해요.",
            "Leave blank for Windows only. Enter a name such as Ubuntu to start that distribution and read selected histories using Python 3. Meetings run in Windows."),13,Muted));
        if(launched) panel.Children.Add(Label(Pick("변경 후 트레이에서 종료하고 다시 열면 적용돼요.",
            "Changes take effect after you quit from the tray and reopen."),14,Peach));
        panel.Children.Add(ActionButton(launched?Pick("저장","Save"):Pick("시작하기","Start"),()=>{
            if(wsl.Text.Trim()!="" && !System.Text.RegularExpressions.Regex.IsMatch(wsl.Text.Trim(),@"\A[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}\z")){
                MessageBox.Show(Pick("배포판 이름을 확인해 주세요.","Check the distribution name."));return;
            }
            prefs.Wsl=wsl.Text.Trim();
            prefs.Providers=new[]{"codex","claude","agy"}.Where(selected.Contains).ToArray();
            prefs.Save();window.Close();
            if(!launched)Begin(prefs.Selection);
        },true));
        window.ShowDialog();
    }
}
