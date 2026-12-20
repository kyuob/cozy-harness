using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using static Cozy.Text;

namespace Cozy;

sealed partial class Shell
{
    static readonly string Current=typeof(Shell).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion;
    static readonly HttpClient http=new(new HttpClientHandler{UseCookies=false,AllowAutoRedirect=false,UseDefaultCredentials=false})
        {Timeout=TimeSpan.FromSeconds(35)};
    readonly DispatcherTimer daily=new(){Interval=TimeSpan.FromDays(1)};
    readonly TextBlock updateState=Label("",13,Muted);
    CancellationTokenSource? pendingCheck;
    (Release Release,string File)? update;
    bool manual;
    Window? updatesDialog;
    void ConfigureUpdates(System.Windows.Forms.ContextMenuStrip menu)
    {
        try {
            if(Directory.Exists(Server.Data))foreach(var path in Directory.EnumerateFiles(Server.Data,"Update-*.exe")){
                var name=Path.GetFileNameWithoutExtension(path);
                if(name.StartsWith("Update-",StringComparison.Ordinal) && Guid.TryParseExact(name[7..],"D",out _))
                    RemoveInstaller(path);
            }
        }catch(IOException){}catch(UnauthorizedAccessException){}
        menu.Items.Insert(3,new System.Windows.Forms.ToolStripMenuItem(Pick("업데이트 확인…","Check for updates…"),null,(_,_)=>UpdateDialog()));
        daily.Tick+=(_,_)=>Check(true);
        Loaded+=(_,_)=>{if(prefs.Automatic && !Current.Contains('-')){daily.Start();Check(true);}};
        Closed+=(_,_)=>{daily.Stop();pendingCheck?.Cancel();};
    }
    void UpdateDialog()
    {
        if(updatesDialog!=null){updatesDialog.Activate();return;}
        Restore();
        var fields=new StackPanel{Margin=new Thickness(22)};
        var panel=updatesDialog=new Window{Owner=this,Width=460,Height=420,Background=Ink,Content=Scroll(fields),
            Title=Pick("업데이트 확인","Check for updates"),WindowStartupLocation=WindowStartupLocation.CenterOwner};
        fields.Children.Add(Label("Cozy Harness  "+Current,19));
        fields.Children.Add(Label(Pick("확인을 누르면 GitHub에서 Windows 정식 버전만 확인해요. 자동 업데이트는 앱 실행 시와 매일 확인하고, 검증된 파일을 앱 종료 시 설치해요.",
            "Check GitHub for stable Windows releases. Automatic updates check at launch and daily, then install a verified update on quit."),14,Muted));
        var auto=Option(Pick("자동 업데이트","Automatic updates"),prefs.Automatic,v=>{
            prefs.Automatic=v;prefs.Save();
            if(v){daily.Start();Check(true);}
            else{daily.Stop();pendingCheck?.Cancel();Discard();updateState.Text=Pick("예약된 설치를 취소했어요.","Pending install cancelled.");}
        });
        fields.Children.Add(auto);
        if(Current.Contains('-')){
            auto.IsChecked=false;auto.IsEnabled=false;
            fields.Children.Add(Label(Pick("시험판은 수동 확인만 지원해요.","Preview builds only support manual checks."),14,Peach));
        }
        fields.Children.Add(updateState);
        var row=Row();
        row.Children.Add(ActionButton(Pick("확인","Check"),()=>Check(false),true));
        row.Children.Add(ActionButton(Pick("GitHub 릴리스","GitHub releases"),()=>{
            try{Process.Start(new ProcessStartInfo(Release.Repo){UseShellExecute=true});}catch{updateState.Text=Pick("브라우저를 열지 못했어요.","Could not open browser.");}
        }));
        row.Children.Add(ActionButton(Pick("닫기","Close"),panel.Close));
        fields.Children.Add(row);
        panel.Closed+=(_,_)=>{fields.Children.Remove(updateState);updatesDialog=null;};
        panel.ShowDialog();
    }

    static async Task<HttpResponseMessage> Get(Uri uri,CancellationToken cancel,bool redirects)
    {
        for(int redirect=0;redirect<=4;redirect++){
            using var request=new HttpRequestMessage(HttpMethod.Get,uri);
            request.Headers.UserAgent.ParseAdd("CozyHarness-Windows");
            var response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,cancel);
            if(response.StatusCode==HttpStatusCode.OK)return response;
            var next=response.Headers.Location;
            var status=(int)response.StatusCode;
            response.Dispose();
            if(!redirects||status is <300 or >=400||next==null||!next.IsAbsoluteUri||next.Scheme!="https"||
                next.Host is not ("release-assets.githubusercontent.com" or "objects.githubusercontent.com" or "github.com"))
                throw new IOException();
            uri=next;
        }
        throw new IOException();
    }
    static async Task CopyBounded(HttpResponseMessage response,Stream destination,long max,CancellationToken token)
    {
        if(response.Content.Headers.ContentLength>max)throw new InvalidDataException();
        using var src=await response.Content.ReadAsStreamAsync(token);
        var buf=new byte[81920];int count;
        while((count=await src.ReadAsync(buf,token))>0){
            max-=count;if(max<0)throw new InvalidDataException();
            await destination.WriteAsync(buf.AsMemory(0,count),token);
        }
    }
    async void Check(bool automatic)
    {
        if(automatic && (Current.Contains('-')||pendingCheck!=null||update!=null||!prefs.Automatic))return;
        if(!automatic && manual)return;
        if(!automatic)manual=true;
        using var timeout=new CancellationTokenSource(automatic?TimeSpan.FromMinutes(5):TimeSpan.FromSeconds(25));
        if(automatic)pendingCheck=timeout;
        var token=timeout.Token;
        string? path=null;
        try{
            updateState.Text=Pick("확인하는 중…","Checking…");
            using var response=await Get(new Uri("https://api.github.com/repos/kyuob/cozy-harness/releases?per_page=30"),token,false);
            using var buffer=new MemoryStream();
            await CopyBounded(response,buffer,3000000,token);
            var release=Release.Latest(System.Text.Encoding.UTF8.GetString(buffer.ToArray()));
            updateState.Text=release==null?Pick("Windows 정식 릴리스가 아직 없어요.","No stable Windows release found."):
                !release.NewerThan(Current)?Pick("최신 버전이에요.","Up to date."):
                Pick($"Windows {release.Version} 버전이 있어요.",$"Windows {release.Version} available.");
            if(!automatic||release==null||!release.NewerThan(Current))return;
            await Task.Run(()=>Trust.Signer(Environment.ProcessPath!),token);
            path=Path.Combine(Server.Data,"Update-"+Guid.NewGuid()+".exe");
            using(var download=await Get(release.Url,token,true))
            await using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                await CopyBounded(download,output,release.Size,token);
            }
            var file=path;
            await Task.Run(()=>{using var locked=File.OpenRead(file);Trust.Verify(file,release,locked);},token);
            if(closed||!prefs.Automatic||token.IsCancellationRequested)return;
            update=(release,path);path=null;
            updateState.Text=Pick("종료할 때 설치해요.","Ready to install on quit.");
        }catch{
            if(!token.IsCancellationRequested || !automatic || prefs.Automatic)
                updateState.Text=Pick("업데이트를 확인하거나 검증하지 못했어요. GitHub 릴리스를 확인하세요.","Could not check or verify. See GitHub releases.");
        }finally{
            if(path!=null)RemoveInstaller(path);
            if(automatic)pendingCheck=null;else manual=false;
        }
    }
    static void RemoveInstaller(string path){try{File.Delete(path);}catch(IOException){}catch(UnauthorizedAccessException){}}
    void Discard(){if(update is {} ready)RemoveInstaller(ready.File);update=null;}
    internal void InstallOnExit()
    {
        if(!prefs.Automatic||Current.Contains('-')||update is not {} ready)return;
        try {
            using var locked=File.OpenRead(ready.File);
            Trust.Verify(ready.File,ready.Release,locked);
            Process.Start(new ProcessStartInfo(ready.File,"--after "+Environment.ProcessId){UseShellExecute=false});
        }catch{Discard();}
    }
}
