import AppKit
import CryptoKit
import Security
import SwiftUI

// Manual checks send only an anonymous GET to this product's public release endpoint.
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

    private final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    static func check(installed: String) async -> Self {
        do { return parse(try await response(), installed: installed) }
        catch { return .unavailable }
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
    func open() {
        if window == nil {
            let panel = NSPanel(contentViewController: NSHostingController(rootView: UpdatePanel()))
            panel.isReleasedWhenClosed = false
            panel.delegate = self
            panel.hidesOnDeactivate = false
            panel.styleMask = [.titled, .closable]
            panel.title = updateText("업데이트 확인", "Check for Updates")
            panel.center()
            window = panel
        }
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func close() { window?.close() }
    func windowWillClose(_ notification: Notification) { window = nil }
}

func updateText(_ ko: String, _ en: String) -> String {
    tr(ko, en)
}

struct UpdatePanel: View {
    @ObservedObject private var updater = Updates.shared
    @State private var checking = false
    @State var result: ReleaseStatus?
    private var version: String { ReleaseStatus.installed.isEmpty ? "—" : ReleaseStatus.installed }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label(updateText("코지 하네스", "Cozy Harness"), systemImage: "arrow.down.circle")
                .font(.title2.bold())
            Text(updateText("설치된 버전  \(version)", "Installed version  \(version)")).foregroundStyle(.secondary)
            Divider()
            Group {
                if checking {
                    HStack {
                        ProgressView().controlSize(.small)
                        Text(updateText("GitHub에서 확인하는 중…", "Checking GitHub…"))
                    }
                } else {
                    switch result {
                    case nil:
                        Text(updateText("GitHub에서 최신 정식 버전을 확인할까요? 작업 폴더나 대화를 보내지 않아요.",
                                        "Check GitHub for the latest stable release? No workspace data or chats are sent."))
                    case .current:
                        Label(updateText("새로 설치할 업데이트가 없어요.", "No update available."), systemImage: "checkmark.circle")
                    case .unavailable:
                        Text(updateText("최신 버전을 확인하지 못했어요. 네트워크를 확인하거나 잠시 후 다시 시도하세요.",
                                        "Couldn’t check for updates. Check your connection or try again later."))
                    case .newer(let tag, let hasDisk):
                        Text(updateText("새 버전 \(tag)을 사용할 수 있어요.", "\(tag) is available.")).font(.headline)
                        if hasDisk, let url = ReleaseStatus.disk(tag) {
                            Text(updateText("작업을 저장하고 앱을 종료한 뒤, DMG를 열어 응용 프로그램 폴더의 앱을 교체하세요.",
                                            "Save your work and quit the app. Open the DMG and replace the app in Applications."))
                            Link(updateText("DMG 다운로드", "Download DMG"), destination: url)
                        } else {
                            Text(updateText("DMG를 확인할 수 없어요. 릴리스 페이지에서 파일을 확인하세요.",
                                            "DMG unavailable. Check the release page for files."))
                        }
                        Link(updateText("릴리스 노트 보기", "View release notes"),
                             destination: ReleaseStatus.releases.appendingPathComponent("tag").appendingPathComponent(tag))
                    }
                }
            }.fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Divider()
            Toggle(updateText("자동 업데이트", "Automatic updates"),
                   isOn: Binding(get: { updater.enabled }, set: updater.setEnabled))
            Text(updateText("실행할 때와 이후 매일 GitHub에서 새 버전을 확인해요. 다운로드한 앱의 서명과 공증을 확인하고 앱을 종료할 때 설치해요.",
                            "Check GitHub at launch and daily. Download and verify the signed, notarized app and install it on quit."))
                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if updater.enabled && !updater.message.isEmpty {
                Text(updater.message).font(.callout).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                if result == .unavailable {
                    Link(updateText("GitHub 릴리스", "GitHub releases"), destination: ReleaseStatus.releases)
                }
                Spacer()
                Button(updateText("닫기", "Close")) { UpdateWindow.shared.close() }.keyboardShortcut(.cancelAction)
                Button(result == nil ? updateText("확인", "Check") : updateText("다시 확인", "Check again")) {
                    checking = true
                }.disabled(checking).keyboardShortcut(.defaultAction)
            }
        }
        .padding(24).frame(width: 456, height: 480)
        .background(Color(nsColor: .windowBackgroundColor))
        .task(id: checking) {
            guard checking else { return }
            let response = await ReleaseStatus.check(installed: ReleaseStatus.installed)
            guard !Task.isCancelled else { return }
            result = response
            checking = false
        }
    }
}
