import AppKit
import CryptoKit
import Security
import SwiftUI

// Startup and manual checks send an anonymous GET to the product's public release endpoint.
enum ReleaseStatus: Equatable, Sendable {
    case unavailable, current, newer(String, hasDisk: Bool = false)

    static let repository = "kyuob/cozy-harness"
    static let product = "CozyHarness"
    static let endpoint = URL(string: "https://api.github.com/repos/\(repository)/releases/latest")!
    static let releases = URL(string: "https://github.com/\(repository)/releases")!
    static var installed: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }
    private static let limit = 512 * 1024

    struct Feed: Decodable {
        struct Asset: Decodable {
            let name: String
            let state: String
            let size: Int
            let digest: String?
            let browser_download_url: String
        }
        let tag_name: String
        let body: String?
        let draft, prerelease: Bool
        let assets: [Asset]?
    }

    static func parts(_ version: String) -> [Int]? {
        let parts = version.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, parts.allSatisfy({
            (1...6).contains($0.utf8.count) && ($0.count == 1 || $0.first != "0") &&
            $0.utf8.allSatisfy { (48...57).contains($0) }
        }) else { return nil }
        return parts.compactMap { Int($0) }
    }

    static func disk(_ tag: String) -> URL? {
        let version = String(tag.dropFirst())
        guard tag.first == "v", parts(version) != nil else { return nil }
        let file = "\(product)-\(version)-arm64.dmg"
        return releases.appendingPathComponent("download").appendingPathComponent(tag).appendingPathComponent(file)
    }

    static func archive(_ tag: String) -> URL? {
        disk(tag)?.deletingPathExtension().appendingPathExtension("zip")
    }

    static func parse(_ data: Data, installed: String) -> Self {
        guard data.count <= limit, let feed = try? JSONDecoder().decode(Feed.self, from: data),
              !feed.draft, !feed.prerelease, let expected = disk(feed.tag_name),
              let next = parts(String(feed.tag_name.dropFirst())), let local = parts(installed)
        else { return .unavailable }
        guard local.lexicographicallyPrecedes(next) else { return .current }
        let found = feed.assets?.contains {
            $0.name == expected.lastPathComponent && $0.state == "uploaded" && $0.size > 0 &&
            $0.browser_download_url == expected.absoluteString
        } ?? false
        return .newer(feed.tag_name, hasDisk: found)
    }

    final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    static func response() async throws -> Data {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 12
        config.timeoutIntervalForResource = 18
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: endpoint)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue(product + "-UpdateCheck", forHTTPHeaderField: "User-Agent")
        let (bytes, response) = try await session.bytes(for: request, delegate: NoRedirect())
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              response.url == endpoint, response.expectedContentLength <= limit else { throw UpdateProblem.rejected }
        var data = Data()
        for try await byte in bytes {
            guard data.count < limit, !Task.isCancelled else { throw UpdateProblem.rejected }
            data.append(byte)
        }
        return data
    }

}

@MainActor final class UpdateWindow: NSObject, NSWindowDelegate {
    static let shared = UpdateWindow()
    private var window: NSPanel?
    func open(check: Bool = true) {
        if check { Updates.shared.check() }
        if window == nil {
            let panel = NSPanel(contentViewController: NSHostingController(rootView: UpdatePanel()))
            panel.isReleasedWhenClosed = false
            panel.delegate = self
            panel.hidesOnDeactivate = false
            panel.styleMask = [.titled, .closable]
            panel.titlebarAppearsTransparent = true
            panel.titleVisibility = .hidden
            panel.title = updateText("업데이트 확인", "Check for Updates")
            panel.center()
            window = panel
        }
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func close() { window?.close() }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard Updates.shared.phase != .restarting else { return false }
        Updates.shared.remindLater()
        return true
    }
    func windowWillClose(_ notification: Notification) {
        window = nil
    }
}

func updateText(_ ko: String, _ en: String) -> String {
    tr(ko, en)
}

struct ReleaseNote: Equatable {
    let text: String
    let heading: Bool
    let bullet: Bool

    // Display the release body as native text only. Never load remote images or embedded links.
    static func parse(_ body: String, korean: Bool) -> [Self] {
        var lines = body.prefix(32_768).split(whereSeparator: \.isNewline).map {
            $0.trimmingCharacters(in: .whitespaces)
        }
        // Cozy Harness publishes Korean and English sections under separate headings.
        if let first = lines.first, first.hasPrefix("## "), first.contains(where: { $0.isHangul }),
           let split = lines.indices.dropFirst().first(where: {
               lines[$0].hasPrefix("## ") && !lines[$0].contains(where: { $0.isHangul })
           }) {
            lines = korean ? Array(lines[..<split]) : Array(lines[split...])
        }
        return lines.compactMap { line in
            guard !line.isEmpty, line != "---" else { return nil }
            let heading = line.hasPrefix("#")
            let item = line.hasPrefix("- ") || line.hasPrefix("* ")
            let raw = heading ? String(line.drop(while: { $0 == "#" || $0 == " " })) :
                item ? String(line.dropFirst(2)) : line
            let plain = (try? AttributedString(markdown: raw, options: .init(interpretedSyntax: .inlineOnly)))
                .map { String($0.characters) } ?? raw
            // Markdown may leave paired markers around punctuation followed by a Korean particle.
            let text = plain.replacingOccurrences(of: #"\*\*([^*]+)\*\*"#, with: "$1", options: .regularExpression)
            return Self(text: text, heading: heading, bullet: item)
        }
    }
}

private extension Character {
    var isHangul: Bool { ("가"..."힣").contains(self) }
}

struct UpdatePanel: View {
    @ObservedObject var updater: Updates = .shared
    private var version: String { updater.installed.isEmpty ? "—" : updater.installed }
    private var offer: String? { updater.offer }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 14) {
                Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 60, height: 60)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 6) {
                    if let tag = offer {
                        Text(updateText("코지 하네스의 새 버전이 있습니다", "A new version of Cozy Harness is available"))
                            .font(.headline)
                        Text(updateText("현재 버전 \(version)  →  새 버전 \(tag.dropFirst())",
                                        "Installed \(version)  →  Available \(tag.dropFirst())"))
                    } else {
                        Text(updateText("코지 하네스 업데이트", "Cozy Harness Update")).font(.headline)
                        Text(updateText("설치된 버전  \(version)", "Installed version  \(version)"))
                    }
                }
            }
            if let tag = offer {
                ScrollView {
                    VStack(alignment: .leading, spacing: 9) {
                        if updater.notes.isEmpty {
                            Text(updateText("이 버전의 변경 내역은 릴리스 페이지에서 확인하세요.",
                                            "See the release page for details."))
                        }
                        ForEach(Array(updater.notes.enumerated()), id: \.offset) { _, line in
                            HStack(alignment: .firstTextBaseline, spacing: 7) {
                                if line.bullet { Text("•") }
                                Text(verbatim: line.text)
                                    .fontWeight(line.heading ? .semibold : .regular)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        Link(updateText("릴리스 노트 보기 ↗", "View release notes ↗"),
                             destination: ReleaseStatus.releases.appendingPathComponent("tag").appendingPathComponent(tag))
                            .font(.callout)
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(16).textSelection(.enabled)
                }
                .frame(height: 212)
                .background(.quaternary.opacity(0.25), in: RoundedRectangle(cornerRadius: 7))
                .overlay(RoundedRectangle(cornerRadius: 7).stroke(.separator))
            }
            status
            Toggle(updateText("앱 실행 시 새 버전 자동 다운로드 및 설치", "Automatically download and install updates at launch"),
                   isOn: Binding(get: { updater.enabled }, set: updater.setEnabled))
                .disabled(updater.busy)
            HStack(spacing: 10) {
                if offer != nil {
                    Button(updateText("이 버전 건너뛰기", "Skip This Version")) {
                        updater.skip()
                        UpdateWindow.shared.close()
                    }.help(updateText("이 버전의 알림과 자동 설치를 건너뜁니다.", "Skip reminders and automatic installation for this version."))
                    Spacer()
                    Button(updateText("나중에 알리기", "Remind Me Later")) {
                        updater.remindLater()
                        UpdateWindow.shared.close()
                    }.keyboardShortcut(.cancelAction)
                    Button { updater.installNow() } label: {
                        Text(updateText("업데이트 설치", "Install Update"))
                            .fontWeight(.medium).foregroundStyle(.white)
                            .padding(.horizontal, 14).frame(height: 25)
                            .background(Color(nsColor: .systemBlue), in: Capsule())
                    }.buttonStyle(.plain).keyboardShortcut(.defaultAction).disabled(!updater.canUpdate)
                } else {
                    Spacer()
                    Button(updateText("닫기", "Close")) { UpdateWindow.shared.close() }.keyboardShortcut(.cancelAction)
                    Button(updateText("다시 확인", "Check Again")) { updater.check() }
                        .keyboardShortcut(.defaultAction).disabled(updater.busy)
                }
            }.updateButtonShape().disabled(updater.phase == .restarting)
        }
        .controlSize(.regular).padding(.horizontal, 22).padding(.bottom, 22).padding(.top, 12)
        .frame(width: 556)
        .background(Color(nsColor: .windowBackgroundColor))
    }

    @ViewBuilder private var status: some View {
        if updater.busy {
            HStack {
                ProgressView().controlSize(.small)
                Text(updater.phase == .checking
                     ? updateText("새 버전 확인 중…", "Checking for updates…")
                     : updater.phase == .downloading
                     ? updateText("업데이트 다운로드 및 검증 중…", "Downloading and verifying the update…")
                     : updateText("설치 후 다시 여는 중…", "Installing and reopening…"))
            }
        } else if !updater.message.isEmpty {
            HStack {
                Text(updater.message).fixedSize(horizontal: false, vertical: true)
                if case .newer(let tag, true) = updater.result, let url = ReleaseStatus.disk(tag) {
                    Link(updateText("DMG 다운로드", "Download DMG"), destination: url).fixedSize()
                }
            }.font(.callout)
        } else if updater.result == .current {
            Label(updateText("최신 버전입니다.", "You’re up to date."), systemImage: "checkmark.circle")
        } else if updater.result == .unavailable {
            Text(updateText("업데이트를 확인하지 못했어요. 잠시 후 다시 시도하세요.",
                            "Couldn’t check for updates. Try again later."))
        } else if offer != nil {
            Text(updateText("설치가 끝나면 코지 하네스가 다시 열립니다.", "Cozy Harness will reopen after installation."))
                .font(.callout).foregroundStyle(.secondary)
        }
    }
}


private extension View {
    @ViewBuilder func updateButtonShape() -> some View {
        if #available(macOS 14, *) { buttonBorderShape(.capsule) }
        else { self }
    }
}
