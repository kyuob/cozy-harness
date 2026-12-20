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
    struct Package: Sendable {
        let url: URL
        let version: String
        let size: Int
        let digest: String

        init?(_ data: Data, tag: String) {
            guard let feed = try? JSONDecoder().decode(ReleaseStatus.Feed.self, from: data),
                  feed.tag_name == tag, !feed.draft, !feed.prerelease,
                  let zip = ReleaseStatus.archive(tag),
                  let asset = feed.assets?.first(where: { $0.name == zip.lastPathComponent }),
                  asset.state == "uploaded", asset.browser_download_url == zip.absoluteString,
                  (1...160_000_000).contains(asset.size), let hash = asset.digest,
                  hash.hasPrefix("sha256:"), hash.utf8.count == 71,
                  hash.dropFirst(7).allSatisfy({ $0.isHexDigit }) else { return nil }
            url = zip
            version = String(tag.dropFirst())
            size = asset.size
            digest = hash
        }
    }

    static func download(_ package: Package) async throws -> URL {
        try Task.checkCancellation()
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 240
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (file, response) = try await session.download(from: package.url)
        defer { try? FileManager.default.removeItem(at: file) }
        guard (response as? HTTPURLResponse)?.statusCode == 200, response.url?.scheme == "https",
              try file.resourceValues(forKeys: [.fileSizeKey]).fileSize == package.size else { throw UpdateProblem.rejected }
        let archive = try Data(contentsOf: file)
        try validate(archive, digest: package.digest)
        try Task.checkCancellation()
        let fm = FileManager.default
        let stage = try fm.url(for: .itemReplacementDirectory, in: .userDomainMask,
                               appropriateFor: Bundle.main.bundleURL, create: true)
        do {
            let app = try unpack(archive, into: stage.appendingPathComponent("update"))
            try verify(app, version: package.version)
            try Task.checkCancellation()
            return app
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

extension Release {
    static func install(_ app: URL, version: String, restart: Bool) throws {
        let current = Bundle.main.bundleURL
        guard canInstall, unchanged(current) else { throw UpdateProblem.installLocation }
        try verify(app, version: version, assess: false)
        try exchange(current, with: app, restart: restart)
    }

    // Keep the old bundle in staging until the relaunch process has been started.
    static func exchange(_ current: URL, with staged: URL, restart: Bool,
                         relaunch: (URL) throws -> Void = launchAfterExit) throws {
        func swap() throws {
            guard renamex_np(current.path, staged.path, UInt32(RENAME_SWAP)) == 0
            else { throw UpdateProblem.installLocation }
        }
        try swap()
        if restart {
            do { try relaunch(current) }
            catch {
                try swap()
                throw error
            }
        }
    }

    // The fixed script receives the PID and local bundle path as separate arguments.
    // Wait for this process to exit so Launch Services won't activate the old instance.
    static func launchAfterExit(_ app: URL) throws {
        let helper = Process()
        helper.executableURL = URL(fileURLWithPath: "/bin/sh")
        helper.environment = ["PATH": "/usr/bin:/bin"]
        helper.arguments = ["-c", """
            i=0
            while [ "$i" -lt 300 ]; do
                i=$((i + 1))
                if ! kill -0 "$1" 2>/dev/null; then exec /usr/bin/open -n "$2"; fi
                /bin/sleep 0.1
            done
            """, "CozyHarness", String(getpid()), app.path]
        helper.standardInput = FileHandle.nullDevice
        helper.standardOutput = FileHandle.nullDevice
        helper.standardError = FileHandle.nullDevice
        try helper.run()
    }
}

@MainActor final class Updates: ObservableObject {
    static let shared = Updates()
    enum Phase { case idle, checking, downloading, ready, restarting }
    @Published private(set) var enabled: Bool
    @Published private(set) var result: ReleaseStatus?
    @Published private(set) var phase = Phase.idle
    @Published private(set) var notes: [ReleaseNote] = []
    @Published private(set) var message = ""
    var busy: Bool { phase == .checking || phase == .downloading || phase == .restarting }
    var ready: Bool { phase == .ready }
    var canUpdate: Bool { !busy && package != nil && locationOK() }
    var mayRestart: (_ automatic: Bool) -> Bool = { _ in false }
    var present: () -> Void = { UpdateWindow.shared.open(check: false) }
    var terminate: () -> Void = {
        // Leave the download task before AppKit enters its synchronous termination event loop.
        NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
    }

    let installed: String
    private let defaults: UserDefaults
    private let locationOK: () -> Bool
    private let response: @Sendable () async throws -> Data
    private let download: @Sendable (Release.Package) async throws -> URL
    private let install: (URL, String, Bool) throws -> Void
    private var task: Task<Void, Never>?
    private var package: Release.Package?
    private var staged: URL?
    private(set) var automaticInstall = false
    private var backgroundCheck = false
    private var deferredTag: String?
    var offer: String? {
        guard case .newer(let tag, _) = result else { return nil }
        return tag
    }

    init(defaults: UserDefaults = .standard, installed: String = Release.version,
         locationOK: @escaping () -> Bool = { Release.canInstall },
         response: @escaping @Sendable () async throws -> Data = { try await ReleaseStatus.response() },
         download: @escaping @Sendable (Release.Package) async throws -> URL = { try await Release.download($0) },
         install: @escaping (URL, String, Bool) throws -> Void = Release.install) {
        self.defaults = defaults
        self.installed = installed
        self.locationOK = locationOK
        self.response = response
        self.download = download
        self.install = install
        enabled = defaults.bool(forKey: "autoUpdate")
    }

    func setEnabled(_ value: Bool) {
        guard value != enabled, phase != .restarting else { return }
        enabled = value
        defaults.set(value, forKey: "autoUpdate")
        // The checkbox applies to future launches. Never act on the open offer until the user chooses.
        if !value && automaticInstall { cancel() }
    }

    func configure() { check(background: true) }

    func check(background: Bool = false) {
        if !background { backgroundCheck = false }
        guard !busy, !ready else { return }
        backgroundCheck = background
        phase = .checking
        message = ""
        package = nil
        result = nil
        notes = []
        task = Task {
            do {
                let data = try await response()
                try Task.checkCancellation()
                let status = ReleaseStatus.parse(data, installed: installed)
                phase = .idle
                task = nil
                guard case .newer(let tag, _) = status else { result = status; return }
                if backgroundCheck && (tag == defaults.string(forKey: "skippedUpdate") || tag == deferredTag) {
                    return
                }
                let shouldAsk = defaults.string(forKey: "remindUpdate") == tag
                let failed = defaults.bool(forKey: "installFailed")
                defaults.removeObject(forKey: "installFailed")
                let feed = try JSONDecoder().decode(ReleaseStatus.Feed.self, from: data)
                notes = ReleaseNote.parse(feed.body ?? "", korean: updateText("ko", "en") == "ko")
                if !locationOK() {
                    message = updateText("응용 프로그램 폴더로 옮긴 뒤 다시 실행하세요.",
                                         "Move the app to Applications and reopen it.")
                } else if let archive = Release.Package(data, tag: tag) {
                    package = archive
                    if failed {
                        message = updateText("이전 설치에 실패했어요. 다시 시도해 주세요.",
                                             "The previous installation failed. Please try again.")
                    }
                } else {
                    message = updateText("검증할 수 있는 설치 파일이 없어요.", "No verifiable update archive is available.")
                }
                result = status
                guard backgroundCheck else { return }
                if enabled, !shouldAsk, !failed, let package {
                    prepare(package, automatic: true)
                } else {
                    present()
                }
            } catch {
                guard !Task.isCancelled else { return }
                result = .unavailable
                phase = .idle
                task = nil
            }
        }
    }

    func skip() {
        guard let offer, phase != .restarting else { return }
        defaults.set(offer, forKey: "skippedUpdate")
        defaults.removeObject(forKey: "remindUpdate")
        cancel()
    }

    func remindLater() {
        guard phase != .restarting else { return }
        if let offer {
            deferredTag = offer
            defaults.set(offer, forKey: "remindUpdate")
            defaults.removeObject(forKey: "skippedUpdate")
        }
        cancel()
    }

    func installNow() {
        guard canUpdate, let package else { return }
        if ready { restart(automatic: false) }
        else { prepare(package, automatic: false) }
    }

    private func prepare(_ package: Release.Package, automatic: Bool) {
        automaticInstall = automatic
        phase = .downloading
        message = ""
        task = Task {
            do {
                let app = try await download(package)
                guard !Task.isCancelled else { Self.clean(app); return }
                staged = app
                phase = .ready
                task = nil
                restart(automatic: automatic)
            } catch {
                guard !Task.isCancelled else { return }
                task = nil
                phase = .idle
                message = updateText("다운로드 또는 검증에 실패했어요. 기존 앱은 그대로입니다.",
                                     "Download or verification failed. Your app is unchanged.")
                if automatic { present() }
            }
        }
    }

    private func restart(automatic: Bool) {
        guard ready, staged != nil, !automatic || enabled else { return }
        guard mayRestart(automatic) else {
            message = automatic
                ? updateText("작업을 마치고 종료하면 설치합니다. 지금 설치하려면 변경 사항을 먼저 저장하세요.",
                             "The update will install on quit. Save any changes before installing now.")
                : updateText("열려 있는 대화상자를 닫고 다시 시도하세요.",
                             "Close open dialogs before retrying.")
            return
        }
        message = ""
        automaticInstall = automatic
        phase = .restarting
        terminate()
    }

    func restartCancelled() {
        guard phase == .restarting else { return }
        phase = .ready
        message = updateText("재시작을 보류했습니다. 회의와 열린 대화상자를 정리한 뒤 다시 시도하세요.",
                             "Restart postponed. Finish any Council run and close dialogs before retrying.")
    }

    private static func clean(_ app: URL) {
        let directory = app.deletingLastPathComponent()
        guard app.lastPathComponent == ReleaseStatus.product + ".app", directory.lastPathComponent == "update" else { return }
        try? FileManager.default.removeItem(at: app)
        // Remove only empty staging directories, never unrelated sibling files.
        _ = rmdir(directory.path)
        _ = rmdir(directory.deletingLastPathComponent().path)
    }

    func cancel() {
        guard phase != .restarting else { return }
        task?.cancel()
        task = nil
        if let staged { Self.clean(staged) }
        staged = nil
        automaticInstall = false
        phase = .idle
        message = ""
    }

    // Commit a verified update only when the app has accepted the quit request.
    func finishQuit() -> Bool {
        let restart = phase == .restarting
        guard let staged, let package, restart || (automaticInstall && enabled && defaults.bool(forKey: "autoUpdate")) else {
            cancel()
            return !restart
        }
        defer {
            Self.clean(staged)
            self.staged = nil
        }
        do {
            try install(staged, package.version, restart)
            defaults.removeObject(forKey: "installFailed")
            defaults.removeObject(forKey: "skippedUpdate")
            defaults.removeObject(forKey: "remindUpdate")
            return true
        } catch {
            phase = .idle
            if restart {
                message = updateText("업데이트를 설치하지 못했어요. 앱의 위치와 쓰기 권한을 확인하세요.",
                                     "Couldn’t install the update. Check the app location and write permissions.")
                if automaticInstall { present() }
                return false
            }
            defaults.set(true, forKey: "installFailed")
            return true
        }
    }
}
