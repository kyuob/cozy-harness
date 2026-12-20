import SwiftUI
import ServiceManagement

struct SettingsView: View {
    @ObservedObject var updates: Updates
    let connect: () -> Void
    @AppStorage("barOnly", store: Pref.d) var barOnly = false
    @State private var loginStatus = SMAppService.mainApp.status
    @State private var loginError = false
    var body: some View {
        Form {
            Section(tr("시작과 연결", "Startup and connections")) {
                Toggle(tr("로그인 시 열기", "Open at login"), isOn: Binding(get: {
                    loginStatus == .enabled || loginStatus == .requiresApproval
                }, set: { value in
                    do {
                        if value { try SMAppService.mainApp.register() }
                        else { try SMAppService.mainApp.unregister() }
                        loginError = false
                    } catch { loginError = true }
                    loginStatus = SMAppService.mainApp.status
                }))
                if loginError { Text(tr("응용 프로그램 폴더에서 다시 시도하세요.", "Try again from Applications.")) }
                if loginStatus == .requiresApproval {
                    Button(tr("시스템 설정에서 허용", "Allow in System Settings")) { SMAppService.openSystemSettingsLoginItems() }
                }
                Toggle(tr("메뉴 막대로만 시작", "Start in menu bar only"), isOn: $barOnly)
                Button(tr("연결할 도구 선택…", "Choose tools…"), action: connect)
            }
            Section("Cozy Harness " + Release.version) {
                Button(tr("업데이트 확인…", "Check for Updates…")) { UpdateWindow.shared.open() }
                Toggle(tr("자동 업데이트", "Automatic updates"), isOn: Binding(get: { updates.enabled }, set: updates.setEnabled))
                Text(tr("실행 시 GitHub에서 새 버전을 확인합니다. 자동 업데이트를 켜면 설치 후 앱이 다시 열립니다.",
                        "Check GitHub at launch. With automatic updates on, the app installs verified updates and reopens."))
                    .fixedSize(horizontal: false, vertical: true).foregroundStyle(.secondary)
            }
        }.formStyle(.grouped).frame(width: 480, height: 450)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            loginStatus = SMAppService.mainApp.status
        }
    }
}
