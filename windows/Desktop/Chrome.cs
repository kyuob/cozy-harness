using System;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Wpf;
using Forms=System.Windows.Forms;
using static Cozy.Text;

namespace Cozy;

sealed class Preferences
{
    public string Wsl{get;set;}="";
    public string[] Providers {get;set;}=[];
    [System.Text.Json.Serialization.JsonIgnore]
    public string Selection {
        get {
            var ids=new System.Collections.Generic.List<string>();
            foreach(var key in new[]{"codex","claude","agy"}) if(Array.IndexOf(Providers??[],key)>=0)ids.Add(key);
            return ids.Count==0?"none":string.Join(",",ids);
        }
    }
    public bool Started {get;set;}
    public bool Automatic {get;set;}
    public bool ToTray {get;set;}
    public bool Labels {get;set;}
    public bool Banter {get;set;}=true;
    public bool Sound {get;set;}=true;
    public string Theme {get;set;}="buffet";
    static readonly string FileName=Path.Combine(Server.Data,"preferences.json");

    internal static Preferences Load()
    {
        try {
            var p=JsonSerializer.Deserialize<Preferences>(File.ReadAllText(FileName))??new();
            if (!Valid(p.Theme)) p.Theme="buffet";
            return p;
        } catch (Exception ex) when(ex is IOException or JsonException or UnauthorizedAccessException) { return new(); }
    }
    internal static bool Valid(string? theme)=>theme is "airport" or "studio" or "library" or "coworking" or "buffet";
    internal void Save()
    {
        try {
            Directory.CreateDirectory(Server.Data);
            File.WriteAllText(FileName+".tmp",JsonSerializer.Serialize(this));
            File.Move(FileName+".tmp",FileName,true);
        } catch (Exception ex) when(ex is IOException or UnauthorizedAccessException) {
            MessageBox.Show(Pick("설정을 저장하지 못했어요.","Could not save your settings."),"Cozy Harness");
        }
    }
    public string Query=>$"&theme={Theme}&labels={(Labels?1:0)}&banter={(Banter?1:0)}";
}

sealed partial class Shell
{
    readonly Preferences prefs=Preferences.Load();
    readonly Forms.NotifyIcon tray=new();
    readonly StackPanel tools=new(){Orientation=Orientation.Horizontal};
    readonly StackPanel actionBar=new(){Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right};
    Window? small;
    WebView2? compact;
    bool exiting,launched,ready;
    static readonly Brush Panel=Paint(41,37,55),Ink=Paint(32,26,42),Peach=Paint(255,192,137),Muted=Paint(196,190,211);
    static Brush Paint(byte r,byte g,byte b)=>new SolidColorBrush(Color.FromRgb(r,g,b));
    static TextBlock Label(string text,double size=14,Brush? color=null)=>new(){
        Text=text,TextWrapping=TextWrapping.Wrap,FontSize=size,Foreground=color??Brushes.White,
        FontWeight=size>=17?FontWeights.SemiBold:FontWeights.Normal,Margin=new Thickness(0,4,0,6),LineHeight=size*1.4};
    static Button ActionButton(string text,Action action,bool primary=false)
    {
        var button=new Button{Content=text};
        if(primary){button.Background=Peach; button.Foreground=Ink;}
        button.Click+=(_,_)=>action();
        return button;
    }
    static CheckBox Option(string text,bool initial,Action<bool> action)
    {
        var box=new CheckBox{Content=text,IsChecked=initial};
        box.Click+=(_,_)=>action(box.IsChecked==true);
        return box;
    }
    static Border Card(UIElement child)=>new(){Background=Panel,CornerRadius=new CornerRadius(14),
        Padding=new Thickness(22,16,22,18),Child=child,Margin=new Thickness(0,6,0,6)};
    static StackPanel Row()=>new(){Orientation=Orientation.Horizontal};
    static ScrollViewer Scroll(UIElement child)=>new(){Content=child,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
    internal void Restore()
    {
        small?.Hide();
        Show();
        if (WindowState==WindowState.Minimized) WindowState=WindowState.Normal;
        Activate();
    }
    void Quit(){exiting=true;Close();}
    void SetUpChrome()
    {
        var host=new DockPanel();
        var top=new DockPanel{Margin=new Thickness(18,7,12,7)};
        var title=Label("Cozy Harness",17,Peach);
        title.VerticalAlignment=VerticalAlignment.Center;title.Margin=new Thickness(0,0,24,0);
        top.Children.Add(title);
        DockPanel.SetDock(actionBar,Dock.Right);top.Children.Add(actionBar);
        top.Children.Add(tools);
        DockPanel.SetDock(top,Dock.Top);host.Children.Add(top);
        host.Children.Add(stage);Content=host;
        actionBar.Children.Add(ActionButton(Pick("설정","Settings"),()=>Settings()));
        tools.Children.Add(ActionButton(Pick("디오라마","Diorama"),ShowStudio));
        var menu=new Forms.ContextMenuStrip();
        menu.Items.Add(Pick("메인 창 열기","Show window"),null,(_,_)=>Restore());
        menu.Items.Add(Pick("미니 디오라마","Mini diorama"),null,(_,_)=>Mini());
        menu.Items.Add(Pick("도구 연결","Connect tools"),null,(_,_)=>Connections());
        menu.Items.Add(Pick("설정","Settings"),null,(_,_)=>Settings());
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add(Pick("종료","Quit"),null,(_,_)=>Quit());
        SetupBoard(menu);
        ConfigureUpdates(menu);
        tray.Icon=System.Drawing.Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        tray.Text="Cozy Harness"; tray.ContextMenuStrip=menu;
        tray.MouseClick+=(_,e)=>{if(e.Button==Forms.MouseButtons.Left)Mini();};
        tray.BalloonTipClicked+=(_,_)=>Restore();
        tray.Visible=tray.Icon!=null;
        Closing+=(_,e)=>{if(!exiting && tray.Visible && prefs.Started && ready){e.Cancel=true;Hide();}};
        Closed+=(_,_)=>{exiting=true;tray.Visible=false;tray.Icon?.Dispose();tray.Dispose();menu.Dispose();compact?.Dispose();small?.Close();};
        Application.Current.SessionEnding+=(_,_)=>exiting=true;
        PreviewKeyDown+=(_,e)=>{if(e.Key==Key.D1 && Keyboard.Modifiers==ModifierKeys.Control){ ShowStudio();e.Handled=true; }};
    }
    void ShowStudio()
    {
        Restore();
        refresh.Stop();dashboard.Visibility=Visibility.Collapsed;
        stage.Visibility=Visibility.Visible;
    }
    void Welcome()
    {
        var main=new StackPanel{MaxWidth=540,Margin=new Thickness(26),VerticalAlignment=VerticalAlignment.Center};
        main.Children.Add(Label(Pick("첫 실행","WELCOME"),13,Peach));
        main.Children.Add(Label(Pick("어떤 작업을 지켜볼까요?","What would you like to follow?"),26));
        main.Children.Add(Label(Pick("데모는 예시 작업만 표시해요. 실제 작업 기록은 연결한 도구에서만 읽어요. 나중에 설정에서 바꿀 수 있어요.",
            "Demo uses sample activity. Only tools you connect can supply real session history. You can change your choices in Settings."),15,Muted));
        var actions=Row();
        actions.Children.Add(ActionButton(Pick("데모로 시작","Start demo"),()=>Begin("none"),true));
        actions.Children.Add(ActionButton(Pick("도구 연결","Connect tools"),Connections));
        main.Children.Add(actions);
        main.Children.Add(Label(Pick("창을 닫으면 트레이에 남아요. 완전히 종료하려면 트레이 아이콘을 오른쪽 클릭하고 ‘종료’를 선택하세요.",
            "Closing the window keeps Cozy Harness in the tray. Right-click its icon and choose Quit to exit."),13,Muted));
        var welcome=Card(main);welcome.HorizontalAlignment=HorizontalAlignment.Center;welcome.VerticalAlignment=VerticalAlignment.Center;
        browser.Visibility=status.Visibility=Visibility.Collapsed;
        stage.Children.Add(welcome);
    }
    void Begin(string selection)
    {
        if(launched)return;
        launched=true;
        bool returning=prefs.Started;
        if(selection=="none"){prefs.Providers=[];prefs.Wsl="";}
        prefs.Started=true;prefs.Save();
        while(stage.Children.Count>2)stage.Children.RemoveAt(2);
        status.Visibility=browser.Visibility=Visibility.Visible;
        if(returning && prefs.ToTray && tray.Visible)Hide();
        _=OpenStudio(selection);
    }
    async void Mini()
    {
        if(!ready){Restore();return;}
        if(small?.IsVisible==true){small.Hide();return;}
        bool first=small==null;
        if(first){
            compact=new WebView2();
            small=new Window{Width=458,Height=316,Content=compact,Title="Cozy Harness",ShowInTaskbar=false,
                WindowStyle=WindowStyle.ToolWindow,ResizeMode=ResizeMode.NoResize,Background=Ink,Topmost=true};
            small.Deactivated+=(_,_)=>small?.Hide();
            small.Closing+=(_,e)=>{if(!closed&&!exiting&&small!=null){e.Cancel=true;small?.Hide();}};
        }
        var area=Forms.Screen.FromPoint(Forms.Cursor.Position).WorkingArea;
        small!.Show();
        var scale=VisualTreeHelper.GetDpi(small);
        small.Left=area.Right/scale.DpiScaleX-small.Width-10;
        small.Top=area.Bottom/scale.DpiScaleY-small.Height-10;
        small.Activate();
        if(first)try{await Initialize(compact!,"&compact=1");}catch{
            var failed=small;
            small=null;
            compact?.Dispose();compact=null;
            failed?.Close();
            if(!closed)Restore();
        }
    }
    void Settings()
    {
        Restore();
        var page=new StackPanel{Margin=new Thickness(24)};
        var dialog=new Window{Owner=this,Title=Pick("설정","Settings"),Width=510,Height=560,
            WindowStartupLocation=WindowStartupLocation.CenterOwner,Content=Scroll(page),Background=Ink};
        page.Children.Add(ActionButton(Pick("도구 연결","Connect tools"),()=>{dialog.Close();Connections();}));
        page.Children.Add(Label(Pick("화면과 알림","Display and alerts"),20));
        page.Children.Add(Option(Pick("이름표","Nameplates"),prefs.Labels,v=>{prefs.Labels=v;Sync();}));
        page.Children.Add(Option(Pick("말풍선","Banter"),prefs.Banter,v=>{prefs.Banter=v;Sync();}));
        page.Children.Add(Option(Pick("알림 소리","Alert sound"),prefs.Sound,v=>{prefs.Sound=v;prefs.Save();}));
        page.Children.Add(Label(Pick("테마","Theme"),16));
        var themes=new WrapPanel();
        foreach(var (id,title) in new[]{("buffet",Pick("뷔페","Buffet")),("coworking",Pick("오피스","Loft")),
            ("airport",Pick("공항","Airport")),("studio",Pick("스튜디오","Studio")),("library",Pick("도서관","Library"))})
            themes.Children.Add(ActionButton(title,()=>{prefs.Theme=id;Sync();},prefs.Theme==id));
        page.Children.Add(themes);
        page.Children.Add(Label(Pick("시작과 종료","Startup and quit"),19));
        page.Children.Add(Option(Pick("트레이로만 시작","Start in the tray"),prefs.ToTray,v=>{prefs.ToTray=v;prefs.Save();}));
#if COZY_STORE
        AddStoreSettings(page);
#else
        const string Login=@"Software\Microsoft\Windows\CurrentVersion\Run";
        try {
            using var key=Registry.CurrentUser.OpenSubKey(Login);
            var command="\""+Environment.ProcessPath+"\"";
            page.Children.Add(Option(Pick("Windows 로그인 시 열기","Open at sign-in"),(string?)key?.GetValue("CozyHarness")==command,v=>{
                try {
                    using var writable=Registry.CurrentUser.CreateSubKey(Login);
                    if(v)writable.SetValue("CozyHarness",command);
                    else writable.DeleteValue("CozyHarness",false);
                } catch { MessageBox.Show(Pick("시작 프로그램을 변경하지 못했어요.","Unable to change startup settings."));dialog.Close(); }
            }));
        }catch{page.Children.Add(Label(Pick("시작 프로그램을 사용할 수 없어요.","Startup settings are unavailable.")));}
        page.Children.Add(ActionButton(Pick("업데이트 확인…","Check for updates…"),()=>{dialog.Close();UpdateDialog();}));
#endif
        page.Children.Add(ActionButton(Pick("닫기","Close"),dialog.Close,true));
        dialog.ShowDialog();
    }
    int waiting;
    void OnCounters(object? sender,Microsoft.Web.WebView2.Core.CoreWebView2WebMessageReceivedEventArgs e)
    {
        if(!Uri.TryCreate(e.Source,UriKind.Absolute,out var origin) ||
           origin.GetLeftPart(UriPartial.Authority)!=server.Origin.GetLeftPart(UriPartial.Authority) || origin.AbsolutePath!="/")return;
        try {
            var data=e.TryGetWebMessageAsString();
            if(data.Length>256)return;
            using var doc=JsonDocument.Parse(data);
            var root=doc.RootElement;
            var count=root.GetProperty("waiting").GetInt32();
            var id=root.GetProperty("theme").GetString();
            var labels=root.GetProperty("labels").GetBoolean();
            var banter=root.GetProperty("banter").GetBoolean();
            if(count<0 || count>999 || !Preferences.Valid(id))return;
            if(id!=prefs.Theme || prefs.Labels!=labels || prefs.Banter!=banter){
                prefs.Theme=id!;prefs.Labels=labels;prefs.Banter=banter;prefs.Save();
                if(compact!=null)UpdateView(compact);
            }
            tray.Text=count==0?"Cozy Harness":"Cozy Harness · "+Pick($"응답 대기 {count}건",$"{count} waiting");
            if(count>waiting) {
                if(prefs.Sound)System.Media.SystemSounds.Asterisk.Play();
                if(!IsActive)tray.ShowBalloonTip(3500,"Cozy Harness",Pick("작업에 응답이 필요해요.","An agent needs your attention."),Forms.ToolTipIcon.None);
            }
            waiting=count;
        } catch(Exception ex) when(ex is JsonException or InvalidOperationException or ArgumentException or
            System.Collections.Generic.KeyNotFoundException or FormatException) {}
    }
    void Sync()
    {
        prefs.Save();
        foreach(var view in new[]{browser,compact}) if(view!=null)UpdateView(view);
    }
    void UpdateView(WebView2 view)
    {
            if(view.CoreWebView2 is { } web)
                _=web.ExecuteScriptAsync($"window.cozyHarness?.setTheme('{prefs.Theme}');window.cozyHarness?.setLabels({(prefs.Labels?"true":"false")});window.cozyHarness?.setBanter({(prefs.Banter?"true":"false")})");
    }
}
