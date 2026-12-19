import AppKit
import CryptoKit
import Security
import SwiftUI

enum UpdateProblem: Error { case rejected, installLocation }
enum Release {
    static let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    static func numbers(_ v: String) -> [Int]? {
        guard v.range(of: #"^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$"#, options: .regularExpression) != nil else { return nil }
        return v.split(separator: ".").compactMap { Int($0) }
    }
    static func newer(_ next: String, than current: String = version) -> Bool {
        guard let a = numbers(next), let b = numbers(current) else { return false }
        return b.lexicographicallyPrecedes(a)
    }

    // Our release archive contains only stored regular files. Never interpret ZIP links, modes or paths.
    static func unpack(_ data: Data, into root: URL) throws -> URL {
        let fm = FileManager.default
        try fm.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        var pos = 0, entries = 0
        func read(_ offset: Int, _ width: Int) -> Int {
            (0..<width).reduce(0) { $0 | (Int(data[pos + offset + $1]) << (8 * $1)) }
        }
        while data.count - pos >= 30 && read(0,4) == 0x04034b50 {
            entries += 1
            let length = read(18,4), names = read(26,2)
            guard entries <= 3000, names <= 512, read(6,2) & ~0x800 == 0, read(8,2) == 0,
                  read(22,4) == length, read(28,2) == 0, pos + 30 + names + length <= data.count else {
                throw UpdateProblem.rejected
            }
            pos += 30
            let path = String(decoding: data[pos..<(pos + names)], as: UTF8.self)
            let parts = path.components(separatedBy: "/")
            guard path.hasPrefix("CozyHarness.app/Contents/"), parts.allSatisfy({
                !$0.isEmpty && $0 != "." && $0 != ".." && $0.utf8.allSatisfy { (32...126).contains($0) && $0 != 92 && $0 != 58 }
            }) else { throw UpdateProblem.rejected }
            pos += names
            let file = root.appendingPathComponent(path)
            try fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data[pos..<(pos + length)].write(to: file, options: .withoutOverwriting)
            if ["CozyHarness.app/Contents/MacOS/CozyHarness","CozyHarness.app/Contents/Helpers/cozy-harness"].contains(path) {
                try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: file.path)
            }
            pos += length
        }
        guard entries > 0, data.count - pos >= 46, read(0,4) == 0x02014b50 else { throw UpdateProblem.rejected }
        return root.appendingPathComponent("CozyHarness.app")
    }

    static var canInstall: Bool {
        let current = Bundle.main.bundleURL
        return current.pathExtension == "app" && !current.path.contains("/AppTranslocation/") && !current.path.hasPrefix("/Volumes/") &&
            FileManager.default.isWritableFile(atPath: current.deletingLastPathComponent().path)
    }

    static func verify(_ app: URL, version: String, assess: Bool = true) throws {
        var current: SecCode?, running: SecStaticCode?, candidate: SecStaticCode?, requirement: SecRequirement?
        let flags = SecCSFlags()
        guard newer(version), SecCodeCopySelf(flags, &current) == errSecSuccess, let current,
              SecCodeCopyStaticCode(current, flags, &running) == errSecSuccess, let running,
              SecCodeCopyDesignatedRequirement(running, flags, &requirement) == errSecSuccess, let requirement,
              SecStaticCodeCreateWithPath(app as CFURL, flags, &candidate) == errSecSuccess, let candidate,
              SecStaticCodeCheckValidity(candidate, SecCSFlags(rawValue: kSecCSStrictValidate | kSecCSCheckNestedCode | kSecCSCheckAllArchitectures), requirement) == errSecSuccess,
              let bundle = Bundle(url: app), bundle.bundleIdentifier == "dev.cozyharness.menubar",
              bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String == version,
              FileManager.default.fileExists(atPath: app.appendingPathComponent("Contents/CodeResources").path)
        else { throw UpdateProblem.rejected }
        guard assess else { return }
        let policy = Process()
        policy.executableURL = URL(fileURLWithPath: "/usr/sbin/spctl")
        policy.arguments = ["--assess", "--type", "execute", app.path]
        policy.standardError = FileHandle.nullDevice
        try policy.run()
        DispatchQueue.global().asyncAfter(deadline: .now() + 30) {
            if policy.isRunning { policy.terminate() }
        }
        policy.waitUntilExit()
        guard policy.terminationStatus == 0 else { throw UpdateProblem.rejected }
    }
}

extension Release {
    static func fetch() async throws -> (URL, String)? {
        let data = try await ReleaseStatus.response()
        let state = ReleaseStatus.parse(data, installed: version)
        if state == .current { return nil }
        guard case let .newer(tag, _) = state,
              let feed = try? JSONDecoder().decode(ReleaseStatus.Feed.self, from: data),
              let zip = ReleaseStatus.archive(tag),
              let asset = feed.assets?.first(where: { $0.name == zip.lastPathComponent }),
              asset.state == "uploaded", asset.browser_download_url == zip.absoluteString,
              (1...160_000_000).contains(asset.size), let digest = asset.digest, digest.hasPrefix("sha256:")
        else { throw UpdateProblem.rejected }
        try Task.checkCancellation()
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 240
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (file, response) = try await session.download(from: zip)
        defer { try? FileManager.default.removeItem(at: file) }
        guard (response as? HTTPURLResponse)?.statusCode == 200, response.url?.scheme == "https",
              try file.resourceValues(forKeys: [.fileSizeKey]).fileSize == asset.size else { throw UpdateProblem.rejected }
        let archive = try Data(contentsOf: file)
        try validate(archive, digest: digest)
        try Task.checkCancellation()
        let fm = FileManager.default
        let stage = try fm.url(for: .itemReplacementDirectory, in: .userDomainMask,
                               appropriateFor: Bundle.main.bundleURL, create: true)
        do {
            let app = try unpack(archive, into: stage.appendingPathComponent("update"))
            let next = String(tag.dropFirst())
            try verify(app, version: next)
            try Task.checkCancellation()
            return (app, next)
        } catch {
            try? fm.removeItem(at: stage)
            throw error
        }
    }

    static func validate(_ data: Data, digest: String) throws {
        let computed = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        guard "sha256:" + computed == digest else { throw UpdateProblem.rejected }
    }

    // Another process or a manual install may have replaced the app since launch.
    static func unchanged(_ app: URL) -> Bool {
        guard let data = try? Data(contentsOf: app.appendingPathComponent("Contents/Info.plist")),
              let info = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
              let id = Bundle.main.bundleIdentifier, info["CFBundleIdentifier"] as? String == id,
              info["CFBundleShortVersionString"] as? String == version else { return false }
        return true
    }
}

@MainActor final class Updates: ObservableObject {
    static let shared = Updates()
    @Published private(set) var enabled: Bool
    @Published private(set) var busy = false
    @Published private var progress = ""
    @Published private var previousFailure = false
    var message: String {
        let notice = updateText("지난 설치에 실패해 기존 버전을 유지했어요.", "Previous installation failed. Your app was kept.")
        return previousFailure ? notice + " " + progress : progress
    }
    private let defaults: UserDefaults
    private var timer: Timer?
    private var task: Task<Void, Never>?
    private var pending: (URL, String)?

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        enabled = defaults.bool(forKey: "autoUpdate")
    }

    func setEnabled(_ value: Bool) {
        guard value != enabled else { return }
        enabled = value
        defaults.set(value, forKey: "autoUpdate")
        configure()
    }

    func configure() {
        timer?.invalidate()
        timer = nil
        guard enabled else {
            task?.cancel()
            task = nil
            busy = false
            discard()
            previousFailure = false
            progress = ""
            defaults.removeObject(forKey: "installFailed")
            return
        }
        check()
        timer = Timer.scheduledTimer(withTimeInterval: 86400, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.check() }
        }
    }

    func check() {
        guard enabled, !busy, pending == nil else { return }
        if defaults.bool(forKey: "installFailed") {
            defaults.removeObject(forKey: "installFailed")
            previousFailure = true
        }
        guard Release.canInstall else {
            progress = updateText("응용 프로그램 폴더로 옮긴 뒤 다시 실행하세요.", "Move the app to Applications and reopen it.")
            return
        }
        busy = true
        progress = updateText("새 버전을 확인하는 중…", "Checking for updates…")
        task = Task {
            defer { if !Task.isCancelled { busy = false; task = nil } }
            do {
                let next = try await Release.fetch()
                guard !Task.isCancelled && enabled else {
                    if let next { Self.clean(next.0) }
                    return
                }
                pending = next
                if let next {
                    progress = updateText("종료할 때 \(next.1) 버전을 설치해요.", "Version \(next.1) will install when you quit.")
                } else {
                    progress = updateText("새 업데이트가 없어요.", "No update available.")
                }
            } catch {
                if !Task.isCancelled {
                    progress = updateText("업데이트를 확인하거나 준비할 수 없어요.", "Unable to check or prepare the update.")
                }
            }
        }
    }

    private static func clean(_ app: URL) {
        try? FileManager.default.removeItem(at: app.deletingLastPathComponent().deletingLastPathComponent())
    }

    private func discard() {
        if let (app, _) = pending { Self.clean(app) }
        pending = nil
    }

    func installOnQuit() {
        timer?.invalidate()
        task?.cancel()
        defer { discard() }
        guard enabled, defaults.bool(forKey: "autoUpdate"), let (app, next) = pending else { return }
        do {
            let current = Bundle.main.bundleURL
            guard Release.canInstall, Release.unchanged(current) else { throw UpdateProblem.installLocation }
            try Release.verify(app, version: next, assess: false)
            guard renamex_np(current.path, app.path, UInt32(RENAME_SWAP)) == 0 else { throw UpdateProblem.installLocation }
        } catch {
            defaults.set(true, forKey: "installFailed")
        }
    }
}
