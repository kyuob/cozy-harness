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


    @MainActor static func verifyUpdateChoices() async throws {
        let suite = "local.\(ReleaseStatus.product).tests." + UUID().uuidString
        guard let prefs = UserDefaults(suiteName: suite) else { throw UpdateProblem.rejected }
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer {
            prefs.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: root)
        }
        var prompts = 0, restarts = 0
        var installed = [Bool]()
        func launch(_ tag: String = "v2.0.0", background: Bool = true, idle: Bool = true) async throws -> Updates {
            guard let asset = ReleaseStatus.archive(tag) else { throw UpdateProblem.rejected }
            let data = try JSONSerialization.data(withJSONObject: [
                "tag_name": tag, "draft": false, "prerelease": false, "body": "- **Update**",
                "assets": [["name": asset.lastPathComponent, "size": 42, "state": "uploaded",
                            "browser_download_url": asset.absoluteString,
                            "digest": "sha256:" + String(repeating: "a", count: 64)]]
            ])
            let updates = Updates(defaults: prefs, installed: "1.0.0", locationOK: { true },
                                  response: { data }, download: { _ in
                let folder = root.appendingPathComponent("update/" + ReleaseStatus.product + ".app")
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                return folder
            }, install: { _, _, restart in installed.append(restart) })
            updates.mayRestart = { _ in idle }
            updates.present = { prompts += 1 }
            updates.terminate = { restarts += 1 }
            if background { updates.configure() } else { updates.check() }
            try await waitForUpdate(updates)
            return updates
        }
        let korean = ReleaseNote.parse("**업데이트 확인…**을 선택하세요.", korean: true)
        try requireUpdate(korean.first?.text == "업데이트 확인…을 선택하세요.")
        let first = try await launch()
        try requireUpdate(prompts == 1 && first.notes.first?.text == "Update" && first.canUpdate)
        first.skip()
        let skipped = try await launch()
        try requireUpdate(prompts == 1 && !skipped.canUpdate)
        let manual = try await launch(background: false)
        try requireUpdate(manual.canUpdate)
        let newer = try await launch("v2.1.0")
        try requireUpdate(prompts == 2)
        newer.setEnabled(true)
        newer.remindLater()
        try requireUpdate(newer.finishQuit() && installed.isEmpty)
        let reminded = try await launch("v2.1.0")
        try requireUpdate(prompts == 3 && restarts == 0)
        reminded.installNow()
        try await waitForUpdate(reminded)
        try requireUpdate(restarts == 1 && reminded.finishQuit() && installed == [true])
        let automatic = try await launch("v2.2.0")
        try requireUpdate(prompts == 3 && restarts == 2 && automatic.finishQuit() && installed == [true, true])
        let active = try await launch("v2.3.0", idle: false)
        try requireUpdate(active.ready && restarts == 2 && installed.count == 2)
        active.setEnabled(false)
        try requireUpdate(active.finishQuit() && installed.count == 2)
        let cancelled = try await launch("v2.3.0")
        cancelled.installNow()
        try await waitForUpdate(cancelled)
        try requireUpdate(restarts == 3 && cancelled.phase == .restarting)
        cancelled.restartCancelled()
        try requireUpdate(cancelled.ready && cancelled.canUpdate)
        cancelled.remindLater()
        try requireUpdate(cancelled.finishQuit() && installed.count == 2)
        print("PASS release notes, skip, reminder, manual and automatic update")
    }

    @MainActor private static func waitForUpdate(_ updates: Updates) async throws {
        let deadline = ContinuousClock.now.advanced(by: .seconds(3))
        while updates.phase == .checking || updates.phase == .downloading {
            guard ContinuousClock.now < deadline else { throw UpdateProblem.rejected }
            try await Task.sleep(for: .milliseconds(5))
        }
    }

    @MainActor static func main() throws {
        try verifyUpdate()
        try ensure(AppDelegate.councilIdle(Data(#"{"activeRun":null}"#.utf8)))
        try ensure(!AppDelegate.councilIdle(Data(#"{"activeRun":{"id":"example"}}"#.utf8)))
        try ensure(!AppDelegate.councilIdle(Data("{}".utf8)))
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

        // BoardTests pumps AppKit's main run loop synchronously. Start async tests
        // separately so the board's main-queue callbacks can still run.
        var result: Result<Void, Error>?
        Task {
            do {
                try await verifyUpdateChoices()
                result = .success(())
            } catch { result = .failure(error) }
        }
        let deadline = Date().addingTimeInterval(30)
        while result == nil, Date() < deadline { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
        guard let result else { throw UpdateProblem.rejected }
        try result.get()
    }
}
