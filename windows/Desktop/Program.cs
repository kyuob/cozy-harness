using System;
using System.Globalization;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using static Cozy.Text;

namespace Cozy;

static class Text
{
    internal static string Pick(string ko,string en) => CultureInfo.CurrentUICulture.TwoLetterISOLanguageName=="ko" ? ko : en;
}

static class Program
{
    static ResourceDictionary Controls()=>new(){Source=new Uri("pack://application:,,,/Controls.xaml",UriKind.Absolute)};
    // Native runner exercises the real job, handshake and API without opening a window or reading histories.
    static async Task ServiceProbe()
    {
        using var server=new Server();
        await server.Start("none","");
        using var http=new System.Net.Http.HttpClient(new System.Net.Http.HttpClientHandler{UseProxy=false,AllowAutoRedirect=false})
            {Timeout=TimeSpan.FromSeconds(5)};
        var endpoint=new Uri(server.Origin,"/api/themes");
        using var denied=await http.GetAsync(endpoint);
        if((int)denied.StatusCode!=403)throw new IOException();
        http.DefaultRequestHeaders.Add("X-Cozy-Session",server.Page("").Fragment["#cozy=".Length..]);
        using var reply=System.Text.Json.JsonDocument.Parse(await http.GetStringAsync(endpoint));
        if(reply.RootElement.GetProperty("themes").GetArrayLength()!=5)throw new IOException();
    }
    [STAThread] public static void Main(string[] args)
    {
        if(args is ["--self-test"]){
            try{
                var probe=new Application();
                probe.Resources.MergedDictionaries.Add(Controls());
                Task.Run(ServiceProbe).GetAwaiter().GetResult();
                probe.Shutdown();
            }catch(Exception ex){Console.Error.WriteLine($"Host probe {ex.GetType().Name} {ex.HResult:X8}");Environment.ExitCode=4;}
            return;
        }
        if(args is ["--verify-install"]){
            try{
                if(string.IsNullOrWhiteSpace(CoreWebView2Environment.GetAvailableBrowserVersionString()))throw new InvalidOperationException();
                foreach(var file in new[]{"CozyService.exe","assets/public/main.js","assets/public/index.html","assets/cozy-dashboard-builder/SKILL.md"})
                    if(!File.Exists(Path.Combine(AppContext.BaseDirectory,file)))Environment.ExitCode=3;
            }catch(Exception ex){Console.Error.WriteLine($"WebView2 probe {ex.GetType().Name} {ex.HResult:X8}");Environment.ExitCode=8;}
            return;
        }
        if(args is ["--internal",var role]){ Environment.ExitCode=Meeting.Run(role);return; }
        using var singleton=new Mutex(true,@"Local\"+Server.Profile+".Desktop",out bool first);
        using var show=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\"+Server.Profile+".Reopen");
        if (!first) {show.Set();return;}
        var app=new Application{ShutdownMode=ShutdownMode.OnMainWindowClose};
        app.Resources.MergedDictionaries.Add(Controls());
        var shell=new Shell();
        var request=ThreadPool.RegisterWaitForSingleObject(show,(_,_)=>shell.Dispatcher.BeginInvoke(shell.Restore),null,-1,false);
        app.Run(shell);
        request.Unregister(null);
#if !COZY_STORE
        shell.InstallOnExit();
#endif
    }
}

sealed partial class Shell : Window
{
    readonly Server server=new();
    readonly WebView2 browser=new();
    readonly Grid stage=new();
    readonly TextBlock status=new(){Foreground=Brushes.White, FontSize=17, TextAlignment=TextAlignment.Center,
        HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center,
        TextWrapping=TextWrapping.Wrap,Margin=new Thickness(24),Text=Pick("작업실을 여는 중…","Opening your studio…")};
    bool closed;
    internal Shell()
    {
        Title="Cozy Harness"; Width=1120; Height=730; MinWidth=800; MinHeight=540;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        Background=new SolidColorBrush(Color.FromRgb(26,25,37));
        SetUpChrome();
        stage.Children.Add(browser);
        stage.Children.Add(status);
        server.Stopped+=()=>Dispatcher.BeginInvoke(new Action(()=>{
            if(closed)return;
            ready=false;small?.Hide();
            browser.Visibility=Visibility.Collapsed;
            status.Visibility=Visibility.Visible;
            status.Text=Pick("로컬 연결이 끊겼어요. 앱을 다시 열어 주세요.","The local service stopped. Quit and reopen Cozy Harness.");
        }));
        Loaded+=(_,_)=>{if(prefs.Started)Begin(prefs.Selection);else Welcome();};
        Closed+=(_,_)=> { closed=true;browser.Dispose();server.Dispose(); };
    }
    async Task OpenStudio(string selection)
    {
        try {
            server.WslStatus+=ok=>Dispatcher.BeginInvoke(new Action(()=>{
                if(!closed)Title=ok?"Cozy Harness · WSL":"Cozy Harness · "+Pick("WSL 연결 확인 필요","Check WSL connection");
            }));
            await server.Start(selection,prefs.Wsl??"");
            if(closed) return;
            await Initialize(browser,"");
        } catch (Exception e) {
            if(closed) return;
            Restore();
            server.Dispose();
            browser.Visibility=Visibility.Collapsed;
            status.Text=e is WebView2RuntimeNotFoundException ?
                Pick("Microsoft Edge WebView2 런타임을 설치한 후 다시 실행하세요.","Install the Microsoft Edge WebView2 Runtime and reopen Cozy Harness.") :
                Pick("작업실을 열지 못했어요. 앱을 종료하고 다시 열어 주세요.","Couldn’t open the studio. Quit and reopen Cozy Harness.");
        }
    }
    async Task Initialize(WebView2 view,string flags)
    {
        var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Server.Data,"WebView"));
        if(closed)return;
        await view.EnsureCoreWebView2Async(env);
        if(closed)return;
        var web=view.CoreWebView2;
        web.Settings.AreDevToolsEnabled=false;
        web.Settings.AreDefaultContextMenusEnabled=false;
        web.Settings.AreBrowserAcceleratorKeysEnabled=false;
        web.Settings.AreHostObjectsAllowed=false;
        web.Settings.IsWebMessageEnabled=view==browser;
        if(view==browser) web.WebMessageReceived+=OnCounters;
        web.Settings.IsPasswordAutosaveEnabled=false;
        web.Settings.IsGeneralAutofillEnabled=false;
        web.NewWindowRequested+=(_,e)=>e.Handled=true;
        web.PermissionRequested+=(_,e)=>e.State=CoreWebView2PermissionState.Deny;
        web.DownloadStarting+=(_,e)=>e.Cancel=true;
        web.NavigationStarting+=(_,e)=>{
            if (!Uri.TryCreate(e.Uri,UriKind.Absolute,out var uri) ||
                uri.GetLeftPart(UriPartial.Authority)!=server.Origin.GetLeftPart(UriPartial.Authority) || uri.AbsolutePath!="/") e.Cancel=true;
        };
        web.NavigationCompleted+=(_,e)=>{
            if(e.WebErrorStatus==CoreWebView2WebErrorStatus.OperationCanceled) return;
            if(e.IsSuccess && view==browser) { ready=true; status.Visibility=Visibility.Collapsed; }
            else if(view==browser) { view.Visibility=Visibility.Collapsed;status.Text=Pick("연결이 끊겼어요. 앱을 다시 열어 주세요.","Connection interrupted. Reopen Cozy Harness."); }
        };
        web.Navigate(server.Page("&windows=1"+flags+prefs.Query).AbsoluteUri);
    }
}
