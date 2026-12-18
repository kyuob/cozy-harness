import AppKit
import CryptoKit
import Security
import SwiftUI

enum UpdateProblem: Error { case rejected, installLocation }
enum Release {
    static let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    static let feed = "https://api.github.com/repos/kyuob/cozy-harness/releases/latest"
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
        return !current.path.contains("/AppTranslocation/") && !current.path.hasPrefix("/Volumes/") &&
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

    struct Feed: Decodable {
        let tag_name: String
        let draft, prerelease: Bool
        struct Asset: Decodable { let name: String; let size: Int; let digest: String? }
        let assets: [Asset]
    }

    static func fetch() async throws -> (URL, String)? {
        guard let feedURL = URL(string: feed) else { throw UpdateProblem.rejected }
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let (json, response) = try await session.data(from: feedURL)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw UpdateProblem.rejected }
        let result = try JSONDecoder().decode(Feed.self, from: json)
        let next = String(result.tag_name.dropFirst())
        guard result.tag_name.hasPrefix("v"), !result.draft, !result.prerelease, newer(next) else { return nil }
        let filename = "CozyHarness-\(next)-arm64.zip"
        guard let asset = result.assets.first(where: { $0.name == filename }),
              (1...160_000_000).contains(asset.size), let digest = asset.digest,
              let url = URL(string: "https://github.com/kyuob/cozy-harness/releases/download/v\(next)/" + filename)
        else { throw UpdateProblem.rejected }
        let (file, resp) = try await session.download(from: url)
        defer { try? FileManager.default.removeItem(at: file) }
        guard (resp as? HTTPURLResponse)?.statusCode == 200, resp.url?.scheme == "https",
              try file.resourceValues(forKeys: [.fileSizeKey]).fileSize == asset.size else { throw UpdateProblem.rejected }
        let data = try Data(contentsOf: file, options: .mappedIfSafe)
        guard "sha256:" + SHA256.hash(data: data).map({ String(format:"%02x",$0) }).joined() == digest
        else { throw UpdateProblem.rejected }
        let staging = try FileManager.default.url(for: .itemReplacementDirectory, in: .userDomainMask,
            appropriateFor: Bundle.main.bundleURL, create: true)
        do {
            let app = try unpack(data, into: staging.appendingPathComponent("update"))
            try verify(app, version: next)
            return (app, next)
        } catch {
            try? FileManager.default.removeItem(at: staging)
            throw error
        }
    }
}

@MainActor final class Updates: ObservableObject {
    @Published var busy = false
    @Published var message = ""
    private var pending: (URL, String)?
    private var schedule: Timer?
    var enabled: Bool { Pref.d.bool(forKey: "autoUpdate") }

    func configure() {
        schedule?.invalidate()
        if enabled {
            check()
            schedule = Timer.scheduledTimer(withTimeInterval: 86400, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.check() }
            }
        } else {
            discard()
            message = ""
        }
    }
    func check() {
        guard enabled, !busy, pending == nil else { return }
        if Pref.d.bool(forKey: "installFailed") {
            Pref.d.removeObject(forKey: "installFailed")
            message = tr("기존 버전을 유지했습니다. 설치 위치와 권한을 확인하세요.", "Kept the current version. Check its location and permissions.")
            return
        }
        guard Release.canInstall else {
            message = tr("쓰기가 가능한 응용 프로그램 폴더에서 실행하세요.", "Run from a writable Applications folder.")
            return
        }
        busy = true
        message = tr("새 버전을 확인하는 중…","Checking for updates…")
        Task {
            defer { busy = false }
            do {
                pending = try await Release.fetch()
                guard enabled else { discard(); message = ""; return }
                message = pending == nil ? tr("최신 버전입니다.","Up to date.") :
                    tr("종료할 때 업데이트를 설치합니다.","Update will install when you quit.")
            } catch is URLError { message = tr("네트워크 연결을 확인하세요.", "Check your network connection.") }
            catch { message = tr("업데이트를 확인하지 못했습니다.","Couldn’t verify the update.") }
        }
    }
    func discard() {
        if let (app, _) = pending {
            try? FileManager.default.removeItem(at: app.deletingLastPathComponent().deletingLastPathComponent())
        }
        pending = nil
    }
    func installOnQuit() {
        guard enabled, let (app, next) = pending else { return }
        defer { discard() }
        do {
            let current = Bundle.main.bundleURL
            guard Release.canInstall else { throw UpdateProblem.installLocation }
            try Release.verify(app, version: next, assess: false)
            guard renamex_np(current.path, app.path, UInt32(RENAME_SWAP)) == 0 else { throw UpdateProblem.installLocation }
        } catch {
            Pref.d.set(true, forKey: "installFailed")
        }
    }
}
