using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using static Cozy.Text;

namespace Cozy;

sealed partial class Shell
{
    static readonly string StoreUpdates = Pick("Microsoft Store에서 업데이트 확인", "Check updates in Microsoft Store");

    static void ConfigureUpdates(System.Windows.Forms.ContextMenuStrip menu) =>
        menu.Items.Insert(3, new System.Windows.Forms.ToolStripMenuItem(StoreUpdates, null, (_, _) => OpenStore()));

    static void OpenStore() => Launch("ms-windows-store://downloadsandupdates",
        Pick("Microsoft Store에서 업데이트를 확인하세요.", "Check for updates in Microsoft Store."));

    static void Launch(string uri, string fallback)
    {
        try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); }
        catch (System.Exception) { MessageBox.Show(fallback, "Cozy Harness"); }
    }

    static void AddStoreSettings(StackPanel page)
    {
        var startup = Pick("로그인할 때 열려면 Windows 시작 앱에서 Cozy Harness를 켜세요.",
            "To open at sign-in, enable Cozy Harness in Windows Startup apps.");
        page.Children.Add(Label(startup, 14, Muted));
        page.Children.Add(ActionButton(Pick("Windows 시작 앱 설정", "Windows Startup apps"),
            () => Launch("ms-settings:startupapps", startup)));
        page.Children.Add(ActionButton(StoreUpdates, OpenStore));
        page.Children.Add(Label(Pick("개인정보와 AI 콘텐츠", "Privacy and AI content"), 19));
        page.Children.Add(Label(Pick(
            "실제 회의를 승인하면 선택한 AI 도구가 질문과 선택한 내용을 외부 서비스로 보낼 수 있어요. 부적절한 답변은 개인정보와 프로젝트 내용을 제외하고 kyuob@kyuob.com으로 알려 주세요.",
            "When you approve a live meeting, the selected AI tools may send your question and context to their providers. Report inappropriate replies to kyuob@kyuob.com without private or project data."), 14, Muted));
        page.Children.Add(ActionButton(Pick("개인정보 처리방침", "Privacy policy"), () =>
            Launch("https://github.com/kyuob/cozy-harness/blob/main/docs/WINDOWS-STORE.md#privacy",
                Pick("브라우저를 열 수 없어요. kyuob@kyuob.com으로 문의해 주세요.", "Could not open browser. Contact kyuob@kyuob.com."))));
        page.Children.Add(ActionButton(Pick("AI 답변 신고 메일 작성", "Draft AI content report"), () =>
            Launch("mailto:kyuob@kyuob.com?subject=Cozy%20Harness%20AI%20content",
                Pick("kyuob@kyuob.com으로 신고해 주세요.", "Send your report to kyuob@kyuob.com."))));
    }
}
