import Foundation

@main enum Checks {
    static func ensure(_ result: Bool) throws {
        if !result { throw UpdateProblem.rejected }
    }

    static func main() throws {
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
