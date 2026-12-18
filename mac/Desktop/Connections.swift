import Foundation
import SwiftUI

struct AgentTool: Identifiable {
    let id: String
    let title: String
    let commands: [String]
    static let all = [
        AgentTool(id: "codex", title: "Codex", commands: ["codex"]),
        AgentTool(id: "claude", title: "Claude Code", commands: ["claude"]),
        AgentTool(id: "agy", title: "Antigravity / Gemini", commands: ["agy", "gemini"])
    ]
    static var path: String {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let versions = home.appendingPathComponent(".nvm/versions/node")
        let nvm = (try? FileManager.default.contentsOfDirectory(atPath: versions.path)) ?? []
        let search = (ProcessInfo.processInfo.environment["PATH"] ?? "").components(separatedBy: ":")
            + ["/opt/homebrew/bin", "/usr/local/bin", home.appendingPathComponent(".local/bin").path,
               home.appendingPathComponent(".bun/bin").path]
            + nvm.sorted().reversed().map { versions.appendingPathComponent($0 + "/bin").path }
        return search.filter { $0.hasPrefix("/") }.joined(separator: ":")
    }
    func installed(path: String) -> Bool {
        path.components(separatedBy: ":").contains { dir in
            commands.contains { FileManager.default.isExecutableFile(atPath: dir + "/" + $0) }
        }
    }
    static var detected: Set<String> {
        let dirs = path
        return Set(all.filter { $0.installed(path: dirs) }.map(\.id))
    }
}

struct Connections: View {
    let finish: ([String]) -> Void
    @State private var found = AgentTool.detected
    @State private var selected = Set(Pref.d.stringArray(forKey: "connections") ?? [])
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text(tr("도구 연결", "Connect your tools")).font(.title.bold())
                Spacer()
                Button(tr("다시 찾기", "Scan again")) { found = AgentTool.detected }
            }
            Text(tr("선택한 도구의 최근 작업 기록을 이 Mac에서 읽고 작업 카드에 보관합니다. 외부 AI 호출은 직접 회의를 시작할 때만 이루어집니다.",
                    "Read recent activity from selected tools and keep task cards on this Mac. AI services are contacted only when you start a live meeting."))
                .fixedSize(horizontal: false, vertical: true)
            ForEach(AgentTool.all) { tool in
                HStack {
                    Toggle(tool.title, isOn: Binding(get: { selected.contains(tool.id) }, set: { on in
                        if on { selected.insert(tool.id) } else { selected.remove(tool.id) }
                    }))
                    Spacer()
                    Text(found.contains(tool.id) ? tr("설치 감지", "Found") : tr("기록만 연결", "History only"))
                        .foregroundStyle(.secondary)
                }.padding(10).background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
            }
            Text(tr("로그인 상태는 확인하지 않습니다. 작업 카드는 연결 조합별로 보관되며 데모 기록은 저장하지 않습니다.",
                    "Sign-in is not checked. Each tool combination keeps separate cards. Demo cards are temporary."))
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
                Button(tr("데모만 사용", "Demo only")) { finish([]) }
                Spacer()
                Button(tr("선택한 도구 연결", "Connect selected")) { finish(selected.sorted()) }
                    .keyboardShortcut(.defaultAction).buttonStyle(.borderedProminent).tint(mint).disabled(selected.isEmpty)
            }
        }.padding(28).frame(width: 520)
    }
}
