import AppKit
import SwiftUI

var korean: Bool { Locale.preferredLanguages.first?.hasPrefix("ko") == true }
func tr(_ ko: String, _ en: String) -> String { korean ? ko : en }
let mint = Color(red: 0.14, green: 0.47, blue: 0.4)

struct Welcome: View {
    let enter: () -> Void
    var body: some View {
        VStack(spacing: 18) {
            Image(nsImage: NSApplication.shared.applicationIconImage).resizable().frame(width: 116, height: 116)
            Text("Cozy Harness").font(.system(size: 33, weight: .bold, design: .rounded))
            Text(tr("AI 동료들의 작업을 한눈에 살펴보세요.", "See what your AI teammates are working on."))
                .font(.title3)
            Text(tr("메뉴 막대에서 승인 요청과 완료한 작업을 확인하세요.\n연결하면 이 Mac의 최근 에이전트 기록을 읽습니다.",
                    "Check approvals and completed work from the menu bar.\nConnecting reads recent agent history on this Mac."))
                .multilineTextAlignment(.center).foregroundStyle(.secondary).lineSpacing(4)
            Button(action: enter) { Text(tr("시작하기", "Get started")).frame(minWidth: 185) }
                .keyboardShortcut(.defaultAction).buttonStyle(.borderedProminent).controlSize(.large).tint(mint)
        }.padding(36).frame(width: 530)
    }
}

@MainActor
func cozyPanel<Content: View>(_ title: String, _ view: Content) -> NSWindow {
    let w = NSWindow(contentViewController: NSHostingController(rootView: view))
    w.styleMask = [.titled, .closable, .miniaturizable]
    w.title = title
    w.isReleasedWhenClosed = false
    w.center()
    w.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    return w
}
