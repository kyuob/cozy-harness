using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Forms = System.Windows.Forms;

// Separate QA executable. No automation switches or capture code in the product.
static class VisualDriver
{
    static Window shell = null!;
    static WebView2 browser = null!;
    static string output = "";
    static bool ko;
    static string Pick(string a, string b) => ko ? a : b;
    static T Field<T>(string name) => (T)shell.GetType().GetField(name, BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(shell)!;
    static void Require(bool ok, string what) { if (!ok) throw new InvalidOperationException(what); }

    [STAThread]
    static int Main(string[] args)
    {
        if (Environment.GetEnvironmentVariable("COZY_RUNNER") != "github-hosted" || args is not ["ko" or "en"]) return 2;
        using var display = new DisplayMode();
        ko = args[0] == "ko";
        CultureInfo.CurrentUICulture = CultureInfo.DefaultThreadCurrentUICulture = new CultureInfo(Pick("ko-KR", "en-US"));
        output = Directory.CreateDirectory(Path.Combine("captures", args[0])).FullName;
        SeedDashboard();
        var assembly = Assembly.LoadFrom(Path.Combine(AppContext.BaseDirectory, "CozyHarness.dll"));
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        app.Resources.MergedDictionaries.Add(new ResourceDictionary {
            Source = new Uri("pack://application:,,,/CozyHarness;component/Controls.xaml", UriKind.Absolute)
        });
        shell = (Window)Activator.CreateInstance(assembly.GetType("Cozy.Shell", true)!, true)!;
        browser = Field<WebView2>("browser");
        shell.WindowStyle = WindowStyle.None;
        shell.ResizeMode = ResizeMode.NoResize;
        shell.WindowStartupLocation = WindowStartupLocation.Manual;
        shell.Left = shell.Top = 0;
        shell.Width = 980;
        shell.Height = 720;
        shell.Loaded += async (_, _) => {
            int result = 1;
            try { await Run().WaitAsync(TimeSpan.FromMinutes(3)); result = 0; }
            catch (Exception e) { Console.Error.WriteLine($"Visual check: {e.GetType().Name} {e.Message.Split('\n')[0]}"); }
            finally { app.Shutdown(result); }
        };
        return app.Run(shell);
    }

    static void SeedDashboard()
    {
        var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CozyHarness.Store");
        var root = Path.Combine(@"C:\", "PaperGarden-" + Pick("KR", "EN"));
        Require(!Directory.Exists(profile) && !Directory.Exists(root), "Expected disposable profile and project");
        Directory.CreateDirectory(profile);
        foreach (var name in new[] { "Studio", "Notes", "Dashboard", "Garden", "Library", "Calendar" })
            Directory.CreateDirectory(Path.Combine(root, name));
        void Put(string file, string data) {
            var path = Path.Combine(root, file);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, data);
        }
        for (int i=0; i<3; i++) Put($".ai-state/active/task{i}.md", "- Status: in_progress");
        for (int i=0; i<10; i++) Put($".ai-state/goals/goal{i}/goal.json",
            JsonSerializer.Serialize(new { status = i < 8 ? "complete" : "active" }));
        Put("TODO.md", "- [ ] Calendar\n- [ ] Design\n- [ ] Search\n- [ ] Sound");
        Put(".cozy/data/services.json", JsonSerializer.Serialize(new {
            last_run = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
            services = new {
                web = new { name = Pick("미리보기 서버","Preview server"), status = Pick("실행 중","Running") },
                docs = new { name = Pick("문서 검색","Document search"), status = Pick("준비 완료","Ready") },
                tests = new { name = Pick("테스트","Tests"), status = Pick("32개 통과","32 passed") },
                build = new { name = Pick("최근 빌드","Latest build"), status = Pick("성공","Passed") },
                sync = new { name = Pick("에셋 동기화","Asset sync"), status = Pick("완료","Complete") }
            }
        }));
        object Metric(string kr,string en,string field,int target,string direction="above") =>
            new { title=Pick(kr,en), type="number", source="data/garden.json", field, target, direction };
        Put(".cozy/data/garden.json", JsonSerializer.Serialize(new {
            layouts=12, icons=42, strings=184, guides=8, pages=22, links=0
        }));
        Put(".cozy/dashboard.json", JsonSerializer.Serialize(new { version=1, widgets=new[] {
            Metric("완성한 화면","Finished screens","layouts",14),
            Metric("검토한 아이콘","Reviewed icons","icons",42),
            Metric("번역한 문구","Translated strings","strings",200),
            Metric("작성한 가이드","Published guides","guides",8),
            Metric("검토한 페이지","Reviewed pages","pages",24),
            Metric("깨진 링크","Broken links","links",0,"below")
        }}));
        File.WriteAllText(Path.Combine(profile,"folders.json"), JsonSerializer.Serialize(new[] { new { Root = root } }));
    }

    static Button? Find(DependencyObject root, string caption)
    {
        if (root is Button b && b.IsVisible && b.Content as string == caption) return b;
        for (int i=0; i<VisualTreeHelper.GetChildrenCount(root); i++)
            if (Find(VisualTreeHelper.GetChild(root,i),caption) is { } button) return button;
        return null;
    }
    static bool HasLabel(DependencyObject root, string text)
    {
        if (root is TextBlock t && t.Text==text && t.IsVisible) return true;
        for (int i=0; i<VisualTreeHelper.GetChildrenCount(root); i++)
            if (HasLabel(VisualTreeHelper.GetChild(root,i),text)) return true;
        return false;
    }
    static void Click(string caption)
    {
        var button = Find(shell,caption) ?? throw new Exception("Missing button "+caption);
        Require(button.IsEnabled && button.InputHitTest(new Point(button.ActualWidth/2,button.ActualHeight/2))!=null,
            "Cannot interact with "+caption);
        button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
    }
    static async Task Until(string what, Func<Task<bool>> predicate)
    {
        for (int i=0; i<100; i++) {
            if (await predicate()) return;
            await Task.Delay(250);
        }
        throw new TimeoutException(what);
    }
    static Task<string> Js(string script) => browser.CoreWebView2.ExecuteScriptAsync(script);
    static Task WaitJs(string script, string label) => Until(label, async () => await Js("Boolean("+script+")")=="true");
    static async Task Press(string id)
    {
        var r = await Js($"document.getElementById('{id}').click(); true");
        Require(r=="true","Cannot click "+id);
    }
    static async Task Theme(string id)
    {
        await Js($"window.cozyHarness.setTheme('{id}')");
        await WaitJs($"document.querySelector('[data-theme={id}].active')", id);
        await Task.Delay(2100);
    }

    // Never stitch screen regions. On small displays export a single live UI
    // surface at its own pixel size and record which API produced each image.
    static bool fullDisplay;
    static async Task<BitmapSource> Direct(WebView2? web)
    {
        if (web==null) {
            shell.UpdateLayout();
            var frame=new RenderTargetBitmap(1920,1080,96,96,PixelFormats.Pbgra32);
            frame.Render(shell);
            return frame;
        }
        Require(web.IsVisible && web.ActualWidth==1920 && web.ActualHeight==1080, "Unexpected WebView size");
        using var stream=new MemoryStream();
        await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
        stream.Position=0;
        return BitmapFrame.Create(stream,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);
    }

    static void CheckPixels(BitmapSource source)
    {
        Require(source.PixelWidth==1920 && source.PixelHeight==1080, "Invalid HD size");
        var frame=new FormatConvertedBitmap(source,PixelFormats.Bgra32,null,0);
        var pixels=new byte[1920*1080*4];
        frame.CopyPixels(pixels,1920*4,0);
        for (int i=3; i<pixels.Length; i+=4)
            if (pixels[i]!=255) throw new InvalidOperationException($"Transparent pixel at {i/4%1920},{i/4/1920}");
    }

    static async Task Capture(string name, Window window, WebView2? web = null)
    {
        await Task.Delay(600);
        bool native = window!=shell || fullDisplay;
        var result=native ? await WindowFrame.Read(window) : await Direct(web);
        int w=result.PixelWidth, h=result.PixelHeight;
        if (window==shell) CheckPixels(result);
        var method=native?"WGC":web==null?"WPF":"WebView2";
        Console.WriteLine($"Rendered {name} by {method} {(window==shell?"opaque":"mini QA")}");
        var encoder=new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(result));
        using var file=File.Create(Path.Combine(output,name+".png"));
        encoder.Save(file);
        Console.WriteLine($"PASS {name} {w}x{h} {file.Length} bytes");
    }

    static async Task Size(int w,int h)
    {
        shell.MinWidth=w;
        shell.MinHeight=h;
        shell.Width=w;
        shell.Height=h;
        await Task.Delay(450);
        var root=(FrameworkElement)shell.Content;
        Console.WriteLine($"Display requested {w}x{h}, actual {root.ActualWidth}x{root.ActualHeight}");
        Require(root.ActualWidth==w && root.ActualHeight==h, "Client area constrained");
    }

    static async Task Run()
    {
        await Task.Delay(500);
        Console.WriteLine($"UI {CultureInfo.CurrentUICulture.Name} DPI {VisualTreeHelper.GetDpi(shell).PixelsPerInchX}");
        fullDisplay = SystemParameters.PrimaryScreenWidth>=1920 && SystemParameters.PrimaryScreenHeight>=1080;
        Console.WriteLine($"Display primary {SystemParameters.PrimaryScreenWidth}x{SystemParameters.PrimaryScreenHeight} tier {RenderCapability.Tier>>16}, full window {fullDisplay}");
        await Size(1920,1080);
        await Capture("welcome",shell);
        Click(Pick("데모로 시작","Start demo"));
        await Until("WebView2 navigation",()=>Task.FromResult(Field<bool>("ready")));
        Console.WriteLine("PASS navigation, WebView2 "+browser.CoreWebView2.Environment.BrowserVersionString);
        Console.WriteLine("Client diagnostics "+await Js("JSON.stringify({dom:document.readyState,canvas:!!document.getElementById('kitchen-canvas'),bridge:!!window.cozyHarness,locale:document.documentElement.lang})"));
        await WaitJs("window.cozyHarness && document.querySelector('[data-theme].active')", "client startup");
        await WaitJs("document.documentElement.lang==='"+Pick("ko","en")+"'", "locale");
        await WaitJs("document.getElementById('kitchen-canvas').getContext('webgl2')", "WebGL2");
        Console.WriteLine("PASS WebGL2 and locale");
        foreach (var width in new[] { 1044, 1280, 1536, 1920 }) {
            await Size(width, width==1044 ? 788 : width*9/16);
            await WaitJs("window.innerWidth==="+width, "WebView viewport width");
            var fit=await Js("(()=>{const el=document.querySelector('.top-controls');return el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth})()");
            Require(fit=="true", $"Toolbar overflow at {width}");
        }
        Console.WriteLine("PASS toolbar at 1044, 1280, 1536, 1920 CSS pixels");
        if (!fullDisplay) await Size(1920,1080+(int)Math.Round(shell.ActualHeight-browser.ActualHeight));
        await Task.Delay(2400);
        await Capture("buffet",shell,browser);
        await Theme("coworking");
        await Capture("loft",shell,browser);
        await Theme("airport");
        await Press("btn-theme-toggle");
        await Capture("themes",shell,browser);
        await Press("btn-theme-toggle");
        await Theme("library");
        await Press("btn-toggle-drawer");
        await Press("tab-cooking");
        await Js("document.querySelector('[data-demo=requires_action]').click()");
        await WaitJs("document.getElementById('cooking-list').childElementCount>0", "task cards");
        await WaitJs(ko ? "/오전|오후/.test(document.querySelector('.feed-time')?.textContent)"
                        : "/AM|PM/.test(document.querySelector('.feed-time')?.textContent)", "localized clock");
        Console.WriteLine("PASS localized clock");
        await Capture("tasks",shell,browser);
        await Press("btn-toggle-drawer");
        await Theme("studio");
        await Press("btn-council");
        await WaitJs("document.getElementById('council-demo').checked && !document.getElementById('council-options').disabled","demo council");
        var question = Pick("새 프로젝트의 첫 화면에는 무엇을 보여 줄까요?", "What should people see when they open a new project?");
        await Js($"document.getElementById('council-prompt').value={JsonSerializer.Serialize(question)}; document.getElementById('council-prompt').dispatchEvent(new Event('input'))");
        await WaitJs("!document.getElementById('council-action').disabled && document.getElementById('council-progress').textContent.includes('Ctrl')", "meeting shortcut");
        await WaitJs("document.getElementById('kitchen-canvas').clientWidth===window.innerWidth", "full-width scene under council form");
        Console.WriteLine("PASS council setup scene");
        await Capture("council",shell,browser);
        await Press("council-close");
        await Capture("studio",shell,browser);
        if (!fullDisplay) await Size(1920,1080);
        Click(Pick("대시보드","Dashboard"));
        await Until("sample dashboard",()=>Task.FromResult(Field<object?>("snapshot")!=null && !Field<bool>("loading")));
        await Until("sample widgets",()=>Task.FromResult(HasLabel(shell,Pick("깨진 링크","Broken links"))));
        Console.WriteLine("PASS dashboard widgets");
        await Capture("dashboard",shell);
        Click(Pick("내 위젯","My widgets"));
        await Until("custom tab widgets",()=>Task.FromResult(HasLabel(shell,Pick("번역한 문구","Translated strings"))));
        await Capture("widgets",shell);
        var tray=Field<Forms.NotifyIcon>("tray");
        Require(tray.Visible,"tray icon");
        tray.ContextMenuStrip!.Items.Cast<Forms.ToolStripItem>().Single(x=>x.Text==Pick("미니 디오라마","Mini diorama")).PerformClick();
        await Until("mini view",async () => Field<WebView2?>("compact")?.CoreWebView2 is {} web &&
            await web.ExecuteScriptAsync("Boolean(window.cozyHarness && document.querySelector('[data-theme].active'))")=="true");
        await Task.Delay(2100);
        var mini=Field<WebView2>("compact");
        var overlap=await mini.CoreWebView2.ExecuteScriptAsync("""
            (() => {
              const rects = selector => Array.from(document.querySelectorAll(selector), el => el.getBoundingClientRect()).filter(r => r.width);
              const labels=rects('.chef-pill, .board-compact-toggle');
              return rects('.chef-bubble').some(b=>labels.some(r=>b.left<r.right && b.right>r.left && b.bottom>r.top && b.top<r.bottom));
            })()
            """);
        Require(overlap=="false","Mini bubble overlapping label or control");
        Console.WriteLine("PASS mini label clearance");
        await Capture("mini",Field<Window>("small"),Field<WebView2>("compact"));
        Click(Pick("디오라마","Diorama"));
        Console.WriteLine("PASS synthetic UI only, no live meetings");
    }
}
