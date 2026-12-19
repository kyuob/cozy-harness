import Foundation

@main enum Checks {
    static func ensure(_ result: Bool) throws {
        if !result { throw UpdateProblem.rejected }
    }

    private static func requireUpdate(_ value: Bool) throws {
        guard value else { throw UpdateProblem.rejected }
    }
    static func verifyUpdate() throws {
        let disk = "https://github.com/kyuob/cozy-harness/releases/download/v1.10.1/CozyHarness-1.10.1-arm64.dmg"
        func response(_ tag: String, state: String = "uploaded", draft: Bool = false,
                      preview: Bool = false, url: String? = nil) throws -> ReleaseStatus {
            let asset: [String: Any] = ["name": ReleaseStatus.product + "-1.10.1-arm64.dmg",
                                       "state": state, "size": 100, "browser_download_url": url ?? disk]
            let json = try JSONSerialization.data(withJSONObject: [
                "tag_name": tag, "draft": draft, "prerelease": preview, "assets": [asset]
            ])
            return ReleaseStatus.parse(json, installed: "1.9.12")
        }
        try requireUpdate(ReleaseStatus.disk("v1.10.1")?.absoluteString == disk)
        try requireUpdate(ReleaseStatus.archive("v1.10.1")?.absoluteString == String(disk.dropLast(3)) + "zip")
        try requireUpdate(try response("v1.10.1") == .newer("v1.10.1", hasDisk: true))
        try requireUpdate(try response("v1.10.1", url: "https://example.invalid/") == .newer("v1.10.1"))
        try requireUpdate(try response("v1.10.1", state: "open") == .newer("v1.10.1"))
        try requireUpdate(try response("v1.10.1", preview: true) == .unavailable)
        try requireUpdate(try response("v1.10.1", draft: true) == .unavailable)
        try requireUpdate(try response("v1.9.12") == .current)
        try requireUpdate(try response("v1.8.99") == .current)
        for tag in ["v01.10.1", "v1.10.1\n", "v1.10.1-beta", "v1.2", "v1.2.3/other", "10.0.0", "v9999999.1.1"] {
            try requireUpdate(try response(tag) == .unavailable)
        }
        try requireUpdate(ReleaseStatus.parse(Data(), installed: "1.0.0") == .unavailable)
        let bytes = Data("abc".utf8)
        try Release.validate(bytes, digest: "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        try requireUpdate((try? Release.validate(bytes, digest: "sha256:wrong")) == nil)
        print("PASS update metadata, stable versions, official DMG, ZIP URL and digest")
    }

    static func main() throws {
        try verifyUpdate()
        if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--extract-to" {
            let input = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2]))
            do {
                _ = try Release.unpack(input, into: URL(fileURLWithPath: CommandLine.arguments[3]))
            } catch { exit(2) }
            return
        }
        var pending = StartupSignal()
        try ensure(pending.consume(Data("other\nCOZY_RE".utf8)) == nil)
        try ensure(pending.consume(Data("ADY 4378\n".utf8)) == 4378)
        try ensure(Release.newer("1.10.1", than: "1.9.9"))
        try ensure(Release.newer("1.1.0", than: "1.0.0"))
        for wrong in ["1.0.0", "0.6.0", "2.0.0-beta", "../2.0.0", "v2.0.0"] {
            try ensure(!Release.newer(wrong, than: "1.0.0"))
        }
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("cozy-check-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let path = URL(fileURLWithPath: CommandLine.arguments[1])
        let archive = try Data(contentsOf: path)
        let app = try Release.unpack(archive, into: tmp.appendingPathComponent("valid"))
        try ensure(FileManager.default.isExecutableFile(atPath: app.appendingPathComponent("Contents/MacOS/CozyHarness").path))
        try ensure(FileManager.default.isExecutableFile(atPath: app.appendingPathComponent("Contents/Helpers/cozy-harness").path))
        guard let bundle = Bundle(url:app), let skill = BoardModel.skill(in:bundle) else { throw BoardFailure.invalid }
        try BoardTests.run(in: tmp,skill:skill)
        if CommandLine.arguments.contains("--check-integrity") {
            let check = Process()
            check.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
            check.arguments = ["--verify", "--deep", "--strict", app.path]
            try check.run()
            check.waitUntilExit()
            try ensure(check.terminationStatus == 0)
        }
        var bad = archive
        bad.replaceSubrange(30..<33, with: Data("../".utf8))
        let outside = try? Release.unpack(bad, into: tmp.appendingPathComponent("rejected"))
        try ensure(outside == nil)
        print("Startup framing, versions, ZIP extraction and traversal rejection OK")
    }
}
