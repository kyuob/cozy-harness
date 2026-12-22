// Cozy Harness Mac app.
// Always shows "❓ waiting  🍳 working  ✅ done" in the menu bar and opens the diorama in a popover.
// Right-click menu: theme, nameplates, sound, open in browser, quit.
// Each app owns its server. A port conflict selects a private ephemeral port.
import AppKit
import WebKit
import SwiftUI

let port: String = {
    let env = ProcessInfo.processInfo.environment
    let path = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".cozy-harness/port")
    let saved = try? String(contentsOf: path, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
    let raw = env["COZY_HARNESS_PORT"] ?? env["PORT"] ?? saved ?? "4318"
    guard let number = UInt16(raw), number > 0 else { return "4318" }
    return String(number)
}()
struct StartupSignal {
    private var buffer = Data()
    mutating func consume(_ bytes: Data) -> UInt16? {
        buffer.append(bytes)
        while let newline = buffer.firstIndex(of: 10) {
            let line = String(decoding: buffer.prefix(upTo: newline), as: UTF8.self)
            buffer.removeSubrange(...newline)
            if line.hasPrefix("COZY_READY "), let value = UInt16(line.dropFirst(11)), value > 0 { return value }
        }
        if buffer.count > 4096 { buffer.removeAll() }
        return nil
    }
}

struct Counts { var working = 0; var waiting = 0; var done = 0; var online = false }
struct ThemeInfo { let id: String; let icon: String; let name: String }

// Preferences shared by the menu and the popover page.
enum Pref {
    static let d = UserDefaults.standard
    static var theme: String? { get { d.string(forKey: "theme") } set { d.set(newValue, forKey: "theme") } }
    static var labels: Bool { get { d.bool(forKey: "labels") } set { d.set(newValue, forKey: "labels") } }
    static var banter: Bool { get { d.object(forKey: "banter") as? Bool ?? true } set { d.set(newValue, forKey: "banter") } }
    // Sound defaults to on.
    static var sound: Bool { get { d.object(forKey: "sound") as? Bool ?? true } set { d.set(newValue, forKey: "sound") } }
    // Menu bar title: "full" = ❓ waiting 🍳 working ✅ done (default), "working" = 🍳 working only (❓ added while something waits).
    static var titleStyle: String { get { d.string(forKey: "titleStyle") ?? "full" } set { d.set(newValue, forKey: "titleStyle") } }
}

let smallSize = NSSize(width: 560, height: 315)

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSPopoverDelegate, NSWindowDelegate, WKNavigationDelegate {
    private var statusItem: NSStatusItem!
    private let popover = NSPopover()
    private var webView: WKWebView!
    private let updates = Updates.shared
    private var settingsWindow: NSWindow?
    private var mainWindow: NSWindow?
    private var mainPage: WKWebView?
    private let board = BoardModel()
    private var boardView: NSView?
    private var sections: NSSegmentedControl?
    private var pageLoaded = false
    private var showingBoard = false
    private var restoreBoard = false
    private var opening = false
    private var quitting = false
    private var welcome: NSWindow?
    private var access = UUID().uuidString
    private var startup = StartupSignal()
    private var baseURL = URL(string: "http://127.0.0.1:\(port)")!
    private var ready = false
    private var compactLoaded = false
    private var startupPipe: Pipe?
    private var server: Process?
    private var timer: Timer?
    private var lastWaiting = 0
    private var sigterm: DispatchSourceSignal?
    private var themes: [ThemeInfo] = []
    private var lastCounts = Counts()

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenus()
        board.startDailyRecording()
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "🍳 …"
        statusItem.button?.target = self
        statusItem.button?.action = #selector(onClick(_:))
        statusItem.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])

        let config = WKWebViewConfiguration()
        webView = WKWebView(frame: NSRect(origin: .zero, size: smallSize), configuration: config)
        webView.navigationDelegate = self
        let vc = NSViewController()
        vc.view = webView
        popover.contentViewController = vc
        popover.contentSize = smallSize
        popover.behavior = .transient
        popover.delegate = self

        signal(SIGTERM, SIG_IGN)
        let src = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        src.setEventHandler { NSApp.terminate(nil) }
        src.resume()
        sigterm = src

        if !Pref.d.bool(forKey: "welcome1") {
            showWelcome()
        } else { begin() }
        updates.mayRestart = { [weak self] automatic in
            guard let self, !self.quitting, NSApp.modalWindow == nil,
                  !NSApp.windows.contains(where: { $0.attachedSheet != nil }) else { return false }
            return !automatic || (self.welcome?.isVisible != true && self.settingsWindow?.isVisible != true)
        }
        if !CommandLine.arguments.contains("--skip-launch-update-check") { updates.configure() }
    }

    private func showWelcome() {
        if let welcome, welcome.isVisible { welcome.makeKeyAndOrderFront(nil); return }
        welcome = cozyPanel("Cozy Harness", Welcome { [weak self] in
            self?.welcome?.close()
            self?.chooseTools()
        })
    }

    @objc private func chooseTools() {
        if let welcome, welcome.isVisible { welcome.makeKeyAndOrderFront(nil); return }
        welcome = cozyPanel("Cozy Harness", Connections { [weak self] selection in
            Pref.d.set(selection, forKey: "connections")
            Pref.d.set(true, forKey: "welcome1")
            self?.welcome?.close()
            guard self?.timer == nil else {
                let alert = NSAlert()
                alert.messageText = tr("다음 실행부터 연결 설정이 바뀝니다.", "Connection changes apply on next launch.")
                alert.runModal()
                return
            }
            self?.opening = true
            self?.begin()
        })
    }

    private func begin() {
        guard timer == nil else { return }
        opening = opening || !Pref.d.bool(forKey: "barOnly")
        startServerIfNeeded()
        timer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in Task { @MainActor in self?.refresh() } }
        refresh()
    }

    static func councilIdle(_ data: Data) -> Bool {
        guard let status = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return status["activeRun"] is NSNull
    }

    // A meeting can also be running in the browser. Ask our own helper before stopping it.
    private func canStopHelper() async -> Bool {
        guard let child = server, child.isRunning else { return true }
        guard ready else { return false }
        let url = baseURL.appendingPathComponent("api/council/status")
        var request = URLRequest(url: url, timeoutInterval: 3)
        request.setValue(access, forHTTPHeaderField: "X-Cozy-Session")
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        guard let (data, response) = try? await session.data(for: request, delegate: ReleaseStatus.NoRedirect()),
              response.url == url, (response as? HTTPURLResponse)?.statusCode == 200,
              server === child, child.isRunning else { return false }
        return Self.councilIdle(data)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard updates.phase == .restarting else {
            return updates.finishQuit() ? .terminateNow : .terminateCancel
        }
        Task {
            guard await canStopHelper(), updates.mayRestart(updates.automaticInstall) else {
                updates.restartCancelled()
                sender.reply(toApplicationShouldTerminate: false)
                return
            }
            sender.reply(toApplicationShouldTerminate: updates.finishQuit())
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        board.stopDailyRecording()
        board.display(false)
        timer?.invalidate()
        if let child = server, child.isRunning {
            child.terminate()
            if updates.phase == .restarting {
                // Give the owned helper time to release its port and state files before relaunch.
                for _ in 0..<100 {
                    if !child.isRunning { break }
                    usleep(20_000)
                }
            }
        }
    }

    func popoverDidClose(_ notification: Notification) {
        webView.evaluateJavaScript("window.cozyHarness?.setWorkspace(false)", completionHandler: nil)
    }

    @objc private func openUpdates() { UpdateWindow.shared.open() }
    @objc private func openSettings() {
        if let w = settingsWindow, w.isVisible { w.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true); return }
        settingsWindow = cozyPanel(tr("설정", "Settings"), SettingsView(updates: updates) { [weak self] in self?.chooseTools() })
    }

    @objc private func onClick(_ sender: NSStatusBarButton) {
        if NSApp.currentEvent?.type == .rightMouseUp {
            let menu = NSMenu()
            menu.addItem(withTitle: tr("도구 연결…","Connect Tools…"), action: #selector(chooseTools), keyEquivalent: "").target = self
            menu.addItem(withTitle: tr("메인 창 열기","Open Main Window"), action: #selector(openMain), keyEquivalent: "1").target = self
            menu.addItem(withTitle: tr("대시보드","Dashboard"), action: #selector(openBoard), keyEquivalent: "2").target = self
            menu.addItem(.separator())
            menu.addItem(withTitle: tr("업데이트 확인…","Check for Updates…"), action: #selector(openUpdates), keyEquivalent: "").target = self
            menu.addItem(withTitle: tr("설정…","Settings…"), action: #selector(openSettings), keyEquivalent: ",").target = self
            let themeItem = NSMenuItem(title: tr("테마", "Theme"), action: nil, keyEquivalent: "")
            let sub = NSMenu()
            let current = Pref.theme ?? "buffet"
            for t in themes {
                let it = NSMenuItem(title: "\(t.icon) \(t.name)", action: #selector(pickTheme(_:)), keyEquivalent: "")
                it.target = self
                it.representedObject = t.id
                it.state = t.id == current ? .on : .off
                sub.addItem(it)
            }
            if themes.isEmpty { sub.addItem(withTitle: tr("연결 대기 중","Waiting for server"), action: nil, keyEquivalent: "") }
            themeItem.submenu = sub
            menu.addItem(themeItem)
            let styleItem = NSMenuItem(title: tr("상단바 표시", "Menu Bar Display"), action: nil, keyEquivalent: "")
            let styleMenu = NSMenu()
            for (id, title) in [("full", tr("전체 ❓대기 🍳진행 ✅완료","All ❓Waiting 🍳Working ✅Done")), ("working", tr("진행 중만 🍳","Working only 🍳"))] {
                let it = NSMenuItem(title: title, action: #selector(pickTitleStyle(_:)), keyEquivalent: "")
                it.target = self
                it.representedObject = id
                it.state = Pref.titleStyle == id ? .on : .off
                styleMenu.addItem(it)
            }
            styleItem.submenu = styleMenu
            menu.addItem(styleItem)
            addToggle(menu, tr("이름표", "Nameplates"), Pref.labels, #selector(toggleLabels), "l")
            addToggle(menu, tr("말풍선", "Banter"), Pref.banter, #selector(toggleBanter), "b")
            addToggle(menu, tr("소리", "Sound"), Pref.sound, #selector(toggleSound), "s")
            menu.addItem(.separator())
            menu.addItem(withTitle: tr("브라우저로 열기","Open in Browser"), action: #selector(openBrowser), keyEquivalent: "o").target = self
            menu.addItem(.separator())
            menu.addItem(withTitle: tr("Cozy Harness 종료","Quit Cozy Harness"), action: #selector(quit), keyEquivalent: "q").target = self
            statusItem.menu = menu
            statusItem.button?.performClick(nil)
            statusItem.menu = nil
            return
        }
        guard timer != nil else { showWelcome(); return }
        guard ready else { startServerIfNeeded(); return }
        if popover.isShown {
            popover.performClose(nil)
        } else {
            if !compactLoaded { webView.load(pageRequest(compact: true)); compactLoaded = true }
            popover.show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY)
            popover.contentViewController?.view.window?.makeKey()
        }
    }

    private func addToggle(_ menu: NSMenu, _ title: String, _ on: Bool, _ sel: Selector, _ key: String) {
        let it = NSMenuItem(title: title, action: sel, keyEquivalent: key)
        it.target = self
        it.state = on ? .on : .off
        menu.addItem(it)
    }

    // Apply a change to the popover page right away if it is open (it also gets the prefs as URL params on next open).
    private func js(_ code: String) {
        let source = "window.cozyHarness && window.cozyHarness.\(code)"
        if compactLoaded { webView.evaluateJavaScript(source, completionHandler: nil) }
        mainPage?.evaluateJavaScript(source, completionHandler: nil)
    }

    @objc private func pickTheme(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        Pref.theme = id
        js("setTheme('\(id)')")
    }
    @objc private func toggleLabels() { Pref.labels.toggle(); js("setLabels(\(Pref.labels))") }
    @objc private func toggleBanter() { Pref.banter.toggle(); js("setBanter(\(Pref.banter))") }
    @objc private func toggleSound() { Pref.sound.toggle() }
    @objc private func pickTitleStyle(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        Pref.titleStyle = id
        show(lastCounts, updateTitleOnly: true)
    }

    private func loadThemes() {
        var req = URLRequest(url: baseURL.appendingPathComponent("api/themes"))
        req.setValue(access, forHTTPHeaderField: "X-Cozy-Session")
        req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let d = data,
                  let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                  let list = obj["themes"] as? [[String: Any]] else { return }
            let ts = list.compactMap { t -> ThemeInfo? in
                guard let id = t["id"] as? String, id.range(of: "^[a-z0-9_-]{1,32}$", options: .regularExpression) != nil else { return nil }
                let names = t["name"] as? [String: String]
                return ThemeInfo(id: id, icon: t["icon"] as? String ?? "", name: names?[tr("ko","en")] ?? names?["en"] ?? id)
            }
            DispatchQueue.main.async { self?.themes = ts }
        }.resume()
    }

    @objc private func openBrowser() { if ready { NSWorkspace.shared.open(sessionURL(baseURL)) } }
    @objc private func quit() { NSApp.terminate(nil) }

    private func startServerIfNeeded() {
        if server?.isRunning == true { return }
        guard let res = Bundle.main.resourceURL else { return }
        let exe = res.deletingLastPathComponent().appendingPathComponent("Helpers/cozy-harness")
        guard FileManager.default.isExecutableFile(atPath: exe.path) else { failServer(); return }
        let p = Process()
        p.executableURL = exe
        p.currentDirectoryURL = res
        var env = ProcessInfo.processInfo.environment
        env["HOST"] = "127.0.0.1"
        env["COZY_HARNESS_ROOT"] = res.path
        env["PORT"] = port
        env["COZY_HARNESS_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        let selected = Pref.d.stringArray(forKey: "connections") ?? []
        let allowed = AgentTool.all.map(\.id).filter { selected.contains($0) }
        env["PATH"] = AgentTool.path
        env["COZY_APP_PROVIDERS"] = allowed.isEmpty ? "none" : allowed.joined(separator: ",")
        env["COZY_HARNESS_STATE_PATH"] = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".cozy-harness/mac-" + allowed.joined(separator: "-") + ".json").path
        access = UUID().uuidString
        env["COZY_APP_ACCESS"] = access
        p.environment = env
        startup = StartupSignal()
        statusItem.button?.title = "🍳 …"
        let pipe = Pipe()
        startupPipe = pipe
        p.standardOutput = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self, weak p] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { [weak self, weak p] in
                guard let self, let p, self.server === p, p.isRunning, !self.ready,
                      let bound = self.startup.consume(data),
                      let endpoint = URL(string: "http://127.0.0.1:\(bound)") else { return }
                self.baseURL = endpoint
                self.ready = true
                self.refresh()
                if self.opening { self.openMain() }
            }
        }
        p.terminationHandler = { [weak self] child in
            DispatchQueue.main.async {
                guard let self, self.server === child else { return }
                self.failServer()
            }
        }
        p.standardError = FileHandle.nullDevice
        do {
            try p.run()
            server = p
            DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self, weak p] in
                guard let self, let p, self.server === p, p.isRunning, !self.ready else { return }
                p.terminate()
                self.server = nil
                self.failServer()
            }
        } catch { failServer() }
    }

    private func failServer() {
        guard !quitting else { return }
        ready = false
        show(Counts())
        popover.performClose(nil)
        pageLoaded = false
        if mainWindow != nil && !showingBoard { opening = true; mainWindow?.close() }
        compactLoaded = false
        webView.loadHTMLString("", baseURL: nil)
        let alert = NSAlert()
        alert.messageText = tr("작업 화면을 열 수 없어요", "Could not open the dashboard")
        alert.informativeText = tr("다른 Cozy Harness가 실행 중인지 확인하고 다시 시도하세요.",
                                   "Check whether another copy of Cozy Harness is running and try again.")
        alert.addButton(withTitle: tr("다시 시도", "Retry"))
        alert.addButton(withTitle: tr("닫기", "Close"))
        if alert.runModal() == .alertFirstButtonReturn { opening = !showingBoard; startServerIfNeeded() }
    }

    private func sessionURL(_ url: URL) -> URL {
        var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        parts?.fragment = "cozy=" + access
        return parts?.url ?? url
    }

    private func pageRequest(compact: Bool) -> URLRequest {
        var q = [URLQueryItem(name: "desktop", value: "1"),
                 URLQueryItem(name: "lang", value: tr("ko","en")),
                 URLQueryItem(name: "labels", value: Pref.labels ? "1" : "0"),
                 URLQueryItem(name: "banter", value: Pref.banter ? "1" : "0")]
        if compact { q.append(URLQueryItem(name: "compact", value: "1")) }
        if let theme = Pref.theme { q.append(URLQueryItem(name: "theme", value: theme)) }
        return URLRequest(url: sessionURL(baseURL.appendingPathComponent("/").appending(queryItems: q)))
    }

    @objc private func openBoard() { present(boardMode:true) }

    @objc private func switchPage(_ sender: NSSegmentedControl) {
        if sender.selectedSegment == 1 { openBoard() } else { openMain() }
    }

    @objc private func openMain() {
        guard timer != nil else { sections?.selectedSegment = 1; opening = true; showWelcome(); return }
        guard ready else {
            sections?.selectedSegment = 1
            opening = true
            startServerIfNeeded()
            return
        }
        present(boardMode:false)
    }

    private func present(boardMode: Bool) {
        opening = false
        showingBoard = boardMode
        restoreBoard = boardMode
        popover.performClose(nil)
        NSApp.setActivationPolicy(.regular)
        if mainWindow == nil {
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 720),
                                  styleMask: [.titled, .closable, .resizable, .miniaturizable],
                                  backing: .buffered, defer: false)
            window.title = "Cozy Harness"
            window.minSize = NSSize(width: 780, height: 520)
            window.isReleasedWhenClosed = false
            window.delegate = self
            window.center()
            window.setFrameAutosaveName("CozyDashboard")
            let page = WKWebView()
            page.navigationDelegate = self
            let container = NSView()
            window.contentView = container
            let native = NSHostingView(rootView:BoardView(model:board,skillURL:BoardModel.skill(in:.main)))
            let tabs = NSSegmentedControl(labels:[tr("디오라마","Diorama"),tr("대시보드","Dashboard")],
                                          trackingMode:.selectOne,target:self,action:#selector(switchPage(_:)))
            tabs.segmentStyle = .rounded
            tabs.setWidth(110,forSegment:0)
            tabs.setWidth(110,forSegment:1)
            tabs.translatesAutoresizingMaskIntoConstraints = false
            container.addSubview(tabs)
            NSLayoutConstraint.activate([tabs.centerXAnchor.constraint(equalTo:container.centerXAnchor),
                                         tabs.topAnchor.constraint(equalTo:container.topAnchor, constant:9)])
            for view in [page as NSView, native as NSView] {
                view.translatesAutoresizingMaskIntoConstraints = false
                container.addSubview(view)
                NSLayoutConstraint.activate([
                    view.leadingAnchor.constraint(equalTo:container.leadingAnchor),
                    view.trailingAnchor.constraint(equalTo:container.trailingAnchor),
                    view.bottomAnchor.constraint(equalTo:container.bottomAnchor),
                    view.topAnchor.constraint(equalTo:tabs.bottomAnchor,constant:9)
                ])
            }
            mainPage = page
            boardView = native
            sections = tabs
            mainWindow = window
        }
        sections?.selectedSegment = boardMode ? 1 : 0
        mainPage?.isHidden = boardMode
        boardView?.isHidden = !boardMode
        board.display(boardMode)
        if !boardMode && !pageLoaded {
            mainPage?.load(pageRequest(compact:false))
            pageLoaded = true
        }
        mainWindow?.makeKeyAndOrderFront(nil)
        mainWindow?.makeFirstResponder(boardMode ? sections : mainPage)
        NSApp.activate(ignoringOtherApps: true)
    }

    func windowWillClose(_ notification: Notification) {
        guard let window = notification.object as? NSWindow, window === mainWindow else { return }
        mainPage?.stopLoading()
        mainPage = nil
        board.display(false)
        boardView = nil
        sections = nil
        pageLoaded = false
        if showingBoard { opening = false }
        showingBoard = false
        mainWindow = nil
        NSApp.setActivationPolicy(.accessory)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if restoreBoard { openBoard() } else { openMain() }
        return true
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        let local = url?.scheme == "http" && url?.host == "127.0.0.1" && url?.port == baseURL.port
        decisionHandler((ready && local) || url?.absoluteString == "about:blank" ? .allow : .cancel)
    }

    private func installMenus() {
        let root = NSMenu()
        let app = NSMenu(title: "Cozy Harness")
        root.addItem(withTitle: "Cozy Harness", action: nil, keyEquivalent: "").submenu = app
        app.addItem(withTitle: tr("메인 창 열기","Open Main Window"), action: #selector(openMain), keyEquivalent: "1").target = self
        app.addItem(withTitle: tr("대시보드","Dashboard"), action: #selector(openBoard), keyEquivalent: "2").target = self
        app.addItem(withTitle: tr("업데이트 확인…","Check for Updates…"), action: #selector(openUpdates), keyEquivalent: "").target = self
        app.addItem(withTitle: tr("설정…","Settings…"), action: #selector(openSettings), keyEquivalent: ",").target = self
        app.addItem(withTitle: tr("창 닫기","Close Window"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        app.addItem(withTitle: tr("Cozy Harness 종료","Quit Cozy Harness"), action: #selector(quit), keyEquivalent: "q").target = self
        let edit = NSMenu(title: tr("편집","Edit"))
        root.addItem(withTitle: edit.title, action: nil, keyEquivalent: "").submenu = edit
        for (title, action, key) in [(tr("실행 취소","Undo"),"undo:","z"),(tr("오려두기","Cut"),"cut:","x"),
                                     (tr("복사","Copy"),"copy:","c"),(tr("붙여넣기","Paste"),"paste:","v"),
                                     (tr("모두 선택","Select All"),"selectAll:","a")] {
            edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }
        NSApp.mainMenu = root
    }

    private func refresh() {
        guard ready, server?.isRunning == true else { return }
        var req = URLRequest(url: baseURL.appendingPathComponent("api/snapshot"))
        req.setValue(access, forHTTPHeaderField: "X-Cozy-Session")
        req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            let counts = data.flatMap(Self.parse) ?? Counts()
            DispatchQueue.main.async {
                guard self?.ready == true else { return }
                self?.show(counts)
                if counts.online, self?.themes.isEmpty == true { self?.loadThemes() }
            }
        }.resume()
    }

    nonisolated static func parse(_ data: Data) -> Counts? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        var c = Counts(online: true)
        // Count only real agents (never demo staff), whatever mode the dashboard is in.
        if let chefs = obj["chefs"] as? [[String: Any]] {
            let real = chefs.filter { ($0["synthetic"] as? Bool) != true }
            let busy: Set<String> = ["working", "thinking", "delegating", "error"]
            c.working = real.filter { busy.contains($0["state"] as? String ?? "") }.count
            c.waiting = real.filter { ($0["state"] as? String) == "requires_action" }.count
        }
        // Finished tasks still on the table (cleared when you acknowledge them on the board).
        if let dishes = obj["servedDishes"] as? [[String: Any]] {
            c.done = dishes.filter { ($0["synthetic"] as? Bool) != true }.count
        }
        return c
    }

    private func show(_ c: Counts, updateTitleOnly: Bool = false) {
        lastCounts = c
        guard let button = statusItem.button else { return }
        if !c.online {
            button.title = "🍳 off"
            button.toolTip = tr("연결을 기다리고 있어요","Waiting for connection")
            return
        }
        if Pref.titleStyle == "working" {
            // Short form; still flags approvals so they are never missed.
            button.title = c.waiting > 0 ? "🍳\(c.working) ❓\(c.waiting)" : "🍳\(c.working)"
        } else {
            button.title = "❓\(c.waiting)  🍳\(c.working)  ✅\(c.done)"
        }
        button.toolTip = tr("승인 대기 \(c.waiting) · 진행 중 \(c.working) · 완료 \(c.done)", "Waiting \(c.waiting) · Working \(c.working) · Done \(c.done)")
        if updateTitleOnly { return }
        if c.waiting > lastWaiting && Pref.sound { NSSound(named: "Glass")?.play() }
        lastWaiting = c.waiting
    }
}

#if !COZY_TEST
@main
enum CozyMain {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.accessory)
        withExtendedLifetime(delegate) { app.run() }
    }
}

#endif
