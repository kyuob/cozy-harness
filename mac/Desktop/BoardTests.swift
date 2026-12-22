#if COZY_TEST
import Foundation
import SwiftUI
enum BoardTests {
    @MainActor static func run(in tmp: URL, skill: URL) throws {
        let fm = FileManager.default
        let dir = tmp.appendingPathComponent("Local work")
        func folder(_ p: String) throws {
            try fm.createDirectory(at: dir.appendingPathComponent(p), withIntermediateDirectories: true)
        }
        func write(_ p: String, _ data: String) throws {
            try Data(data.utf8).write(to: dir.appendingPathComponent(p))
        }
        try folder("Example")
        try folder("node_modules")
        try folder(".ssh/keys")
        try Checks.ensure((try? BoardRoot(dir.appendingPathComponent(".ssh/keys"))) == nil)
        try write("Example/README.md","ok")
        try fm.createSymbolicLink(at: dir.appendingPathComponent("outside"), withDestinationURL: tmp)
        try fm.createSymbolicLink(at: dir.appendingPathComponent("alias"), withDestinationURL: dir.appendingPathComponent("Example/README.md"))
        let root = try BoardRoot(dir)
        let suite = "dev.cozyharness.test." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName:suite) }
        let model = BoardModel(defaults:defaults,historyFolder:{tmp.appendingPathComponent("archive")})
        try model.add(dir)
        try model.add(dir)
        let restored = BoardModel(defaults:defaults,historyFolder:{tmp.appendingPathComponent("archive")})
        try Checks.ensure(restored.roots.count == 1 && restored.selected?.path == root.path)
        restored.remove()
        try Checks.ensure(BoardModel(defaults:defaults,historyFolder:{tmp.appendingPathComponent("archive")}).roots.isEmpty && fm.fileExists(atPath:dir.path))
        try folder(".ai-state/active")
        try folder(".ai-state/goals/stale")
        try folder(".ai-state/goals/shipped")
        try folder(".agents/skills/flow")
        try write(".agents/skills/flow/SKILL.md","flow")
        try write(".ai-state/active/demo.md","- Status: in_progress\n- Updated: 2020-01-01T00:00:00Z\n- Lease hours: 2")
        try write(".ai-state/goals/stale/goal.json", #"{"status":"active","created_at":"2020-01-01T00:00:00Z"}"#)
        try write(".ai-state/goals/shipped/goal.json", #"{"status":"complete","completed_at":"2020-01-02T00:00:00Z"}"#)
        try write("TODO.md","- [ ] Try it\n- [x] Build\n```\n- [ ] ignore\n```")
        let repo = Process()
        repo.executableURL = URL(fileURLWithPath:"/usr/bin/git")
        repo.arguments = ["init","--quiet",dir.appendingPathComponent("Example").path]
        repo.environment = ["HOME":tmp.path,"GIT_CONFIG_NOSYSTEM":"1","GIT_CONFIG_GLOBAL":"/dev/null"]
        try repo.run()
        repo.waitUntilExit()
        try Checks.ensure(repo.terminationStatus == 0)
        try folder(".cozy/data")
        let sample = #"{"version":1,"widgets":[{"title":"Tasks","type":"number","source":"data/status.json","field":"build.count","target":3},{"title":"API","type":"status","source":"data/status.json","field":"build.health"}]}"#
        for invalid in ["../status.json","data/../../private.json","data/hidden.json\n","https://example.com","data/.json","data/x/y.json"] {
            let config = sample.replacingOccurrences(of:"data/status.json",with:invalid)
            try Checks.ensure((try? BoardWidget.parse(Data(config.utf8))) == nil)
        }
        let mismatch = sample.replacingOccurrences(of:"number",with:"status")
        try Checks.ensure((try? BoardWidget.parse(Data(mismatch.utf8))) == nil)
        try write(".cozy/dashboard.json",sample)
        try write(".cozy/data/status.json",#"{"build":{"health":"ok","count":true}}"#)
        let scope = try BoardFiles(root)
        var widgetPreview = BoardSnapshot(root:root,when:Date())
        let setupTitle = tr("위젯 초기 설정","Widget setup")
        try Checks.ensure(BoardArea.custom.navigationTitle(in:nil) == setupTitle)
        try Checks.ensure(BoardArea.custom.navigationTitle(in:widgetPreview) == setupTitle)
        widgetPreview.widgets(scope)
        try Checks.ensure(widgetPreview.cards.first?.tone == .unknown)
        try Checks.ensure(BoardArea.custom.navigationTitle(in:widgetPreview) == tr("내 위젯","My widgets"))
        try write(".cozy/data/status.json",#"{"build":{"health":"ok","count":2}}"#)
        widgetPreview.cards = []
        widgetPreview.widgets(scope)
        try Checks.ensure(widgetPreview.cards.first?.tone == .watch && widgetPreview.cards.last?.tone == .good)
        print("Restricted custom widget configuration, targets and data types OK")
        let examples = skill.appendingPathComponent("references",isDirectory:true)
        let copy = tmp.appendingPathComponent("Export")
        try BoardModel.copySkill(examples.deletingLastPathComponent(),to:copy)
        try Checks.ensure(fm.fileExists(atPath:copy.appendingPathComponent("SKILL.md").path))
        try Checks.ensure((try? BoardModel.copySkill(examples.deletingLastPathComponent(),to:copy)) == nil)
        let layout = try Data(contentsOf:examples.appendingPathComponent("layout.json"))
        let sampleCards = try BoardWidget.parse(layout)
        let sampleValues = try JSONSerialization.jsonObject(with:Data(contentsOf:examples.appendingPathComponent("metrics.json")))
        try Checks.ensure(sampleCards.map { $0.card(sampleValues,index:0).tone } == [.good,.watch,.unknown])
        print("Builder skill examples match the native widget reader")
        // Keep the stale-report case 30 minutes later on the same local day.
        let now = Calendar.current.startOfDay(for:Date()).addingTimeInterval(12*3600)
        try write(".cozy/data/services.json","""
        {"last_run":\(now.timeIntervalSince1970),"services":{"build":{"status":"ok"},"render":{"status":"fail"},"disk":{"status":"fail"}}}
        """)
        let state = try BoardSnapshot.read(root, now:now)
        try Checks.ensure(state.cards.contains { $0.id == "services" && $0.value == "1 / 2" && $0.tone == .bad })
        let file = try MonitorFile(dir.appendingPathComponent(".cozy/data/services.json"))
        var stale = BoardSnapshot(root:root,when:now.addingTimeInterval(1801))
        stale.services(try BoardFiles(root),external:file)
        try Checks.ensure(stale.cards.contains { $0.id == "services" && $0.tone == .unknown && $0.count == nil })
        let history = BoardHistory(location:tmp.appendingPathComponent("History"))
        var today = state
        for n in (0...40).reversed() {
            var sample = BoardSnapshot(root:root,when:Calendar.current.date(byAdding:.day,value:-n,to:now)!)
            sample.add("todo",.work,"private",n,"sensitive note")
            today.history = try history.merge(sample)
        }
        today.history = try history.merge(today)
        guard let card = today.cards.first(where: { $0.id == "todo" }) else { throw BoardFailure.invalid }
        try Checks.ensure(today.history.count == 31 && today.change(card,days:30) == -29)
        try Checks.ensure(today.trend(card,days:7).count == 7 && today.change(card,days:14) == -13)
        let stored = try String(contentsOf:history.url(root),encoding:.utf8)
        try Checks.ensure(!stored.contains("private") && !stored.contains("Local work") && !stored.contains("sensitive"))
        try Data("broken".utf8).write(to:history.url(root))
        let repaired = try history.merge(today)
        try Checks.ensure(repaired.count == 1 && repaired.first?.values["serviceTotal"] == 2)
        stale.serviceTotal = 3
        let preserved = try history.merge(stale)
        try Checks.ensure(preserved.last?.values["services"] == 1 && preserved.last?.values["serviceTotal"] == 2)
        try sameDayRemovals(root:root,now:now,history:history)
        print("Daily retention, trends, monitor selection and stale data OK")
        let counts = Dictionary(uniqueKeysWithValues: state.cards.map { ($0.id, $0.count ?? -1) })
        for key in ["skills","stale","todo","changes","goals","projects"] {
            if counts[key] != 1 { print("Unexpected count",key,counts[key] as Any); throw BoardFailure.invalid }
        }
        try Checks.ensure(counts["ahead"] == nil && counts["running"] == 0)
        let summary = BoardGit.parse("# branch.head main\n# branch.ab +2 -3\n")
        try Checks.ensure(summary?.ahead == 2 && summary?.behind == 3 && summary?.branch == "main")
        print("Workflow, rules, real Git worktree and upstream checks OK")
        try preview(model,skill:skill,path:ProcessInfo.processInfo.environment["COZY_BOARD_PREVIEW"])
        try folder("Mirror")
        try write("Mirror/status.json","{}")
        try fm.linkItem(at:dir.appendingPathComponent("Mirror/status.json"),to:dir.appendingPathComponent("hard-link"))
        let mirror = try BoardRoot(dir.appendingPathComponent("Mirror"))
        try Checks.ensure(try BoardFiles(mirror).data("status.json") == nil)
        let empty = try BoardSnapshot.read(mirror)
        try Checks.ensure(empty.cards.allSatisfy { ["disk","projects"].contains($0.id) })
        try Checks.ensure(BoardArea.custom.navigationTitle(in:empty) == setupTitle)
        model.area = .custom
        model.display(true)
        try model.add(dir.appendingPathComponent("Mirror"))
        let timeout = Date().addingTimeInterval(6)
        while model.loading && timeout > Date() { RunLoop.current.run(until:Date().addingTimeInterval(0.05)) }
        try Checks.ensure(model.snapshot?.root.name == "Mirror" && model.snapshot?.rows.isEmpty == true)
        try Checks.ensure(model.area == .custom && model.area.navigationTitle(in:model.snapshot) == setupTitle)
        try preview(model,skill:skill,path:ProcessInfo.processInfo.environment["COZY_BOARD_PREVIEW"].map { $0 + ".setup" },areas:[.custom])
        model.display(false)
        guard let selected = model.selected else { throw BoardFailure.invalid }
        let record = BoardHistory(location:tmp.appendingPathComponent("archive")).url(selected)
        try Checks.ensure(fm.fileExists(atPath:record.path))
        model.display(true)
        model.remove()
        model.display(false)
        let deadline = Date().addingTimeInterval(2)
        while fm.fileExists(atPath:record.path) && Date() < deadline { RunLoop.current.run(until:Date().addingTimeInterval(0.05)) }
        RunLoop.current.run(until:Date().addingTimeInterval(0.15))
        try Checks.ensure(!fm.fileExists(atPath:record.path))
        try write("Mirror/large.md",String(repeating:"x",count:131073))
        let safeReader = try BoardFiles(mirror)
        try Checks.ensure(safeReader.data("large.md") == nil && safeReader.partial)
        try write(".cozy/dashboard.json",#"{"version":1,"widgets":[{"script":"unavailable"}]}"#)
        var rejected = BoardSnapshot(root:root,when:Date())
        rejected.widgets(try BoardFiles(root))
        try Checks.ensure(rejected.cards.isEmpty && rejected.rows.first?.tone == .watch)
        try Checks.ensure(BoardArea.custom.navigationTitle(in:rejected) == setupTitle)
        print("Hard links, oversized input, invalid layouts and rapid workspace switch OK")
        let fs = try BoardFiles(root)
        try Checks.ensure(fs.children() == ["Example","Mirror"] && fs.text("Example/README.md") == "ok")
        try Checks.ensure(fs.text("outside/Local work/Example/README.md") == nil && fs.data("alias") == nil)
        try Checks.ensure(fs.data("../Local work/Example/README.md") == nil && fs.data("/etc/passwd") == nil)
        try Checks.ensure((try? BoardRoot(URL(fileURLWithPath: "/"))) == nil)
        let config = "Example/.git/config"
        try folder("Mirror/.git")
        var partialRepos = try BoardSnapshot.read(root,now:now)
        let repoHistory = BoardHistory(location:tmp.appendingPathComponent("RepoHistory"))
        var baseline = BoardSnapshot(root:root,when:Calendar.current.date(byAdding:.day,value:-7,to:now)!)
        baseline.add("changes",.repositories,"",0,"")
        _ = try repoHistory.merge(baseline)
        partialRepos.history = try repoHistory.merge(partialRepos)
        guard let changed = partialRepos.cards.first(where: { $0.id == "changes" }) else { throw BoardFailure.invalid }
        try Checks.ensure(partialRepos.incomplete.contains("changes") && changed.value == "1")
        try Checks.ensure(changed.note == tr("확인한 저장소","Checked") + " 1/2")
        try Checks.ensure(partialRepos.history.last?.values["changes"] == nil && partialRepos.change(changed,days:7) == nil)
        try fm.removeItem(at:dir.appendingPathComponent("Mirror/.git"))
        print("PASS partial repository count and coverage without a sample or delta")
        let original = fs.text(config) ?? ""
        for unsafe in ["[filter \"x\"]\n clean = ignored","[include]\n path = ignored","[core] fsmonitor = true","[core] worktree = ../"] {
            try write(config,unsafe)
            try Checks.ensure(BoardGit.status(fs,prefix:"Example/") == nil)
        }
        try write(config,original)
        try write("Example/.git/objects/info/alternates","missing")
        try Checks.ensure(BoardGit.status(fs,prefix:"Example/") == nil)
        try fm.removeItem(at:dir.appendingPathComponent("Example/.git/objects/info/alternates"))
        try write("Example/.git/commondir","../elsewhere")
        try Checks.ensure(BoardGit.status(fs,prefix:"Example/") == nil)
        try fm.moveItem(at:dir,to:tmp.appendingPathComponent("Moved"))
        try model.add(tmp.appendingPathComponent("Moved"))
        try Checks.ensure(model.roots.count == 1 && model.selected?.name == "Moved")
        try folder("Replacement")
        try Checks.ensure((try? BoardFiles(root)) == nil)
        print("Scoped workspace discovery and replacement checks OK")
        try dailyHistory(in:tmp)
    }

    static func sameDayRemovals(root: BoardRoot, now: Date, history: BoardHistory) throws {
        var first = BoardSnapshot(root:root,when:now)
        first.add("stale",.work,"",3,"")
        first.add("missing",.repositories,"",2,"")
        first.add("projects",.projects,"",1,"")
        _ = try history.merge(first)
        // Resolved stale goals disappear. An unread repository must keep its last good count.
        var next = BoardSnapshot(root:root,when:now)
        next.add("projects",.projects,"",2,"")
        let files = try BoardFiles(root)
        files.markPartial()
        next.finishSection(files,"missing")
        let updated = try history.merge(next)
        try Checks.ensure(updated.last?.values == ["projects":2,"missing":2])
        try Checks.ensure(try history.load(root).last?.values == updated.last?.values)
        var cleared = BoardSnapshot(root:root,when:now)
        cleared.add("projects",.projects,"",2,"")
        _ = try history.merge(cleared)
        try Checks.ensure(try history.load(root).last?.values == ["projects":2])
        _ = try history.merge(BoardSnapshot(root:root,when:now))
        try Checks.ensure(try history.load(root).isEmpty)
        print("PASS removed cards, unread metrics and final same-day value removal on disk")
    }

    @MainActor static func dailyHistory(in tmp: URL) throws {
        let fm = FileManager.default
        let dir = tmp.appendingPathComponent("Large workspace")
        let goals = dir.appendingPathComponent(".ai-state/goals")
        let sample = Data((#"{"status":"complete"}"# + String(repeating:" ",count:3072)).utf8)
        // Cross both the directory traversal boundary and the general 12 MiB read budget.
        for n in 0..<4100 {
            let target = goals.appendingPathComponent(n == 0 ? "dist" : String(n))
            try fm.createDirectory(at:target,withIntermediateDirectories:true)
            let data = n == 0 ? Data(#"{"status":"closed"}"#.utf8) : sample
            try data.write(to:target.appendingPathComponent("goal.json"))
        }
        let root = try BoardRoot(dir)
        let now = Date()
        let full = try BoardSnapshot.read(root,now:now)
        try Checks.ensure(!full.partial && full.cards.first { $0.id == "goals" }?.count == 4099)
        try Checks.ensure(full.rows.contains { $0.area == .timeline && $0.name == "dist" && $0.detail == tr("종료","Closed") })
        try Checks.ensure(!full.rows.contains { $0.area == .work && $0.name == "dist" })
        let log = BoardHistory(location:tmp.appendingPathComponent("LargeHistory"))
        var past = BoardSnapshot(root:root,when:Calendar.current.date(byAdding:.day,value:-7,to:now)!)
        past.add("projects",.projects,"",1,"")
        past.add("goals",.work,"",4000,"")
        _ = try log.merge(past)
        try Data("{".utf8).write(to:goals.appendingPathComponent("1/goal.json"))
        var broken = try BoardSnapshot.read(root,now:now)
        broken.history = try log.merge(broken)
        let project = broken.cards.first { $0.id == "projects" }!
        let count = full.cards.first { $0.id == "goals" }!
        let partialCount = broken.cards.first { $0.id == "goals" }!
        try Checks.ensure(partialCount.value == "4098" && partialCount.note.contains("4099/4100"))
        try Checks.ensure(partialCount.fraction == 4098.0 / 4099.0 && broken.change(partialCount,days:7) == nil)
        try Checks.ensure(broken.partial && broken.history.last?.values["goals"] == nil)
        try Checks.ensure(broken.change(project,days:7) == -1 && broken.change(count,days:7) == nil)
        var valid = full
        valid.history = try log.merge(full)
        try Checks.ensure(valid.change(count,days:7) == 99)
        let retained = try log.merge(broken)
        try Checks.ensure(retained.count == 2 && retained.last?.values["goals"] == 4099)
        print("PASS 4,100 goals, closed status, incomplete samples and same-day repair")

        let gb = 1_000_000_000
        let low = BoardSnapshot.diskCard(free:55*gb,total:500*gb)
        try Checks.ensure(low.tone == .watch && low.value.contains("11%") && low.value.contains("GB"))
        try Checks.ensure(BoardSnapshot.diskCard(free:9*gb,total:40*gb).tone == .bad)
        try Checks.ensure(BoardSnapshot.diskCard(free:40*gb,total:1000*gb).tone == .bad)
        try Checks.ensure(BoardSnapshot.diskCard(free:20*gb,total:100*gb).tone == .normal)

        let suite = "dev.cozyharness.daily." + UUID().uuidString
        let defaults = UserDefaults(suiteName:suite)!
        defer { defaults.removePersistentDomain(forName:suite) }
        let quiet = tmp.appendingPathComponent("Hidden board")
        try fm.createDirectory(at:quiet,withIntermediateDirectories:true)
        let storage = tmp.appendingPathComponent("Background")
        let model = BoardModel(defaults:defaults,historyFolder:{storage})
        try model.add(quiet)
        let selected = model.selected!
        let history = BoardHistory(location:storage)
        let yesterday = Calendar.current.date(byAdding:.day,value:-1,to:now)!
        var previous = BoardSnapshot(root:selected,when:yesterday)
        previous.add("projects",.projects,"",1,"")
        _ = try history.merge(previous)
        model.startDailyRecording()
        defer { model.stopDailyRecording() }
        let deadline = Date().addingTimeInterval(6)
        while Date() < deadline && (try? history.load(selected).count) != 2 {
            RunLoop.current.run(until:Date().addingTimeInterval(0.03))
        }
        let recorded = try history.load(selected)
        try Checks.ensure(recorded.count == 2 && recorded.last?.values["projects"] == 0 && model.snapshot == nil)
        try fm.createDirectory(at:quiet.appendingPathComponent("New"),withIntermediateDirectories:true)
        let restarted = BoardModel(defaults:defaults,historyFolder:{storage})
        restarted.recordMissingDays()
        RunLoop.current.run(until:Date().addingTimeInterval(0.25))
        let afterRestart = try history.load(selected)
        try Checks.ensure(afterRestart.count == 2 && afterRestart.last?.values["projects"] == 0)
        print("PASS disk thresholds, hidden daily recording and restart deduplication")
    }
    @MainActor static func preview(_ model: BoardModel, skill: URL, path: String?, areas: [BoardArea] = BoardArea.allCases) throws {
        _ = NSApplication.shared
        model.display(true)
        let deadline = Date().addingTimeInterval(8)
        while model.loading && deadline > Date() { RunLoop.current.run(until: Date().addingTimeInterval(0.04)) }
        try Checks.ensure(model.snapshot != nil)
        let size = NSRect(x:0,y:0,width:1040,height:630)
        let window = NSWindow(contentRect:size,styleMask:[.borderless],backing:.buffered,defer:false)
        let view = NSHostingView(rootView:BoardView(model:model,skillURL:skill))
        window.contentView = view
        window.setContentSize(size.size)
        window.displayIfNeeded()
        RunLoop.current.run(until:Date().addingTimeInterval(0.3))
        view.layoutSubtreeIfNeeded()
        for area in areas {
            model.area = area
            if area != .overview { window.setContentSize(NSSize(width:780,height:450)) }
            RunLoop.current.run(until:Date().addingTimeInterval(0.065))
            view.layoutSubtreeIfNeeded()
            guard let bitmap = view.bitmapImageRepForCachingDisplay(in:view.bounds) else { throw BoardFailure.invalid }
            view.cacheDisplay(in:view.bounds,to:bitmap)
            try Checks.ensure(bitmap.pixelsWide >= 780 && bitmap.pixelsHigh >= 450)
            if let path {
                let file = area == .overview ? path : path + "." + area.rawValue + ".png"
                try bitmap.representation(using:.png,properties:[:])?.write(to:URL(fileURLWithPath:file))
            }
        }
        print("Native offscreen view render OK for \(areas.count) section(s)")
        model.display(false)
    }
}
#endif
