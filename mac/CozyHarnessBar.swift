// Cozy Harness menu bar app (beta).
// Always shows "❓ waiting  🍳 working  ✅ done" in the menu bar and opens the diorama in a popover.
// Right-click menu: theme, nameplates, task board, sound, open in browser, quit.
// Starts the bundled `cozy-harness` server when nothing is listening on the configured local port, and stops it on quit.
import AppKit
import WebKit

let port: String = {
    let env = ProcessInfo.processInfo.environment
    let path = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".cozy-harness/port")
    let saved = try? String(contentsOf: path, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
    let raw = env["COZY_HARNESS_PORT"] ?? env["PORT"] ?? saved ?? "4318"
    guard let number = UInt16(raw), number > 0 else { return "4318" }
    return String(number)
}()
let baseURL = URL(string: "http://127.0.0.1:\(port)")!

struct Counts { var working = 0; var waiting = 0; var done = 0; var online = false }
struct ThemeInfo { let id: String; let icon: String; let name: String }

// Preferences shared by the menu and the popover page.
enum Pref {
    static let d = UserDefaults.standard
    static var theme: String? { get { d.string(forKey: "theme") } set { d.set(newValue, forKey: "theme") } }
    static var labels: Bool { get { d.bool(forKey: "labels") } set { d.set(newValue, forKey: "labels") } }
    static var board: Bool { get { d.bool(forKey: "board") } set { d.set(newValue, forKey: "board") } }
    static var workspace: Bool { get { d.bool(forKey: "workspace") } set { d.set(newValue, forKey: "workspace") } }
    // Sound defaults to on.
    static var sound: Bool { get { d.object(forKey: "sound") as? Bool ?? true } set { d.set(newValue, forKey: "sound") } }
    // Menu bar title: "full" = ❓ waiting 🍳 working ✅ done (default), "working" = 🍳 working only (❓ added while something waits).
    static var titleStyle: String { get { d.string(forKey: "titleStyle") ?? "full" } set { d.set(newValue, forKey: "titleStyle") } }
}

let smallSize = NSSize(width: 560, height: 315)
let boardSize = NSSize(width: 860, height: 440)

final class AppDelegate: NSObject, NSApplicationDelegate, NSPopoverDelegate {
    private var statusItem: NSStatusItem!
    private let popover = NSPopover()
    private var webView: WKWebView!
    private var server: Process?
    private var timer: Timer?
    private var lastWaiting = 0
    private var sigterm: DispatchSourceSignal?
    private var themes: [ThemeInfo] = []
    private var lastCounts = Counts()

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "🍳 …"
        statusItem.button?.target = self
        statusItem.button?.action = #selector(onClick(_:))
        statusItem.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])

        let config = WKWebViewConfiguration()
        webView = WKWebView(frame: NSRect(origin: .zero, size: smallSize), configuration: config)
        let vc = NSViewController()
        vc.view = webView
        popover.contentViewController = vc
        popover.contentSize = (Pref.board || Pref.workspace) ? boardSize : smallSize
        popover.behavior = .transient
        popover.delegate = self

        signal(SIGTERM, SIG_IGN)
        let src = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        src.setEventHandler { NSApp.terminate(nil) }
        src.resume()
        sigterm = src

        startServerIfNeeded()
        timer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in self?.refresh() }
        refresh()
    }

    func applicationWillTerminate(_ notification: Notification) {
        server?.terminate()
    }

    func popoverDidClose(_ notification: Notification) {
        webView.evaluateJavaScript("window.cozyHarness?.setWorkspace(false)", completionHandler: nil)
    }

    @objc private func onClick(_ sender: NSStatusBarButton) {
        if NSApp.currentEvent?.type == .rightMouseUp {
            let menu = NSMenu()
            let themeItem = NSMenuItem(title: "테마 Theme", action: nil, keyEquivalent: "")
            let sub = NSMenu()
            let current = Pref.theme ?? "buffet"
            for t in themes {
                let it = NSMenuItem(title: "\(t.icon) \(t.name)", action: #selector(pickTheme(_:)), keyEquivalent: "")
                it.target = self
                it.representedObject = t.id
                it.state = t.id == current ? .on : .off
                sub.addItem(it)
            }
            if themes.isEmpty { sub.addItem(withTitle: "(server offline)", action: nil, keyEquivalent: "") }
            themeItem.submenu = sub
            menu.addItem(themeItem)
            let styleItem = NSMenuItem(title: "상단바 표시 Menu Bar Display", action: nil, keyEquivalent: "")
            let styleMenu = NSMenu()
            for (id, title) in [("full", "전체 ❓대기 🍳진행 ✅완료"), ("working", "진행 중만 🍳")] {
                let it = NSMenuItem(title: title, action: #selector(pickTitleStyle(_:)), keyEquivalent: "")
                it.target = self
                it.representedObject = id
                it.state = Pref.titleStyle == id ? .on : .off
                styleMenu.addItem(it)
            }
            styleItem.submenu = styleMenu
            menu.addItem(styleItem)
            addToggle(menu, "이름표 Nameplates", Pref.labels, #selector(toggleLabels), "l")
            addToggle(menu, "주문표 Task Board", Pref.board, #selector(toggleBoard), "b")
            addToggle(menu, "워크스페이스 Workspace", Pref.workspace, #selector(toggleWorkspace), "w")
            addToggle(menu, "소리 Sound", Pref.sound, #selector(toggleSound), "s")
            menu.addItem(.separator())
            menu.addItem(withTitle: "Open in Browser", action: #selector(openBrowser), keyEquivalent: "o").target = self
            menu.addItem(.separator())
            menu.addItem(withTitle: "Quit Cozy Harness", action: #selector(quit), keyEquivalent: "q").target = self
            statusItem.menu = menu
            statusItem.button?.performClick(nil)
            statusItem.menu = nil
            return
        }
        if popover.isShown {
            popover.performClose(nil)
        } else {
            var q = [URLQueryItem(name: "compact", value: "1")]
            if let t = Pref.theme { q.append(URLQueryItem(name: "theme", value: t)) }
            if Pref.labels { q.append(URLQueryItem(name: "labels", value: "1")) }
            if Pref.board { q.append(URLQueryItem(name: "board", value: "1")) }
            if Pref.workspace { q.append(URLQueryItem(name: "workspace", value: "1")) }
            popover.contentSize = (Pref.board || Pref.workspace) ? boardSize : smallSize
            webView.load(URLRequest(url: baseURL.appendingPathComponent("/").appending(queryItems: q)))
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
        guard popover.isShown else { return }
        webView.evaluateJavaScript("window.cozyHarness && window.cozyHarness.\(code)", completionHandler: nil)
    }

    @objc private func pickTheme(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        Pref.theme = id
        js("setTheme('\(id)')")
    }
    @objc private func toggleLabels() { Pref.labels.toggle(); js("setLabels(\(Pref.labels))") }
    @objc private func toggleBoard() {
        Pref.board.toggle()
        popover.contentSize = (Pref.board || Pref.workspace) ? boardSize : smallSize
        js("setBoard(\(Pref.board))")
    }
    @objc private func toggleWorkspace() {
        Pref.workspace.toggle()
        popover.contentSize = (Pref.board || Pref.workspace) ? boardSize : smallSize
        js("setWorkspace(\(Pref.workspace))")
    }
    @objc private func toggleSound() { Pref.sound.toggle() }
    @objc private func pickTitleStyle(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        Pref.titleStyle = id
        show(lastCounts, updateTitleOnly: true)
    }

    private func loadThemes() {
        var req = URLRequest(url: baseURL.appendingPathComponent("api/themes"))
        req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let d = data,
                  let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                  let list = obj["themes"] as? [[String: Any]] else { return }
            let ts = list.compactMap { t -> ThemeInfo? in
                guard let id = t["id"] as? String else { return nil }
                let names = t["name"] as? [String: String]
                return ThemeInfo(id: id, icon: t["icon"] as? String ?? "", name: names?["ko"] ?? names?["en"] ?? id)
            }
            DispatchQueue.main.async { self?.themes = ts }
        }.resume()
    }

    @objc private func openBrowser() { NSWorkspace.shared.open(baseURL) }
    @objc private func quit() { NSApp.terminate(nil) }

    private func startServerIfNeeded() {
        if fetchCountsSync().online { return }
        guard let res = Bundle.main.resourceURL else { return }
        let exe = res.appendingPathComponent("cozy-harness")
        guard FileManager.default.isExecutableFile(atPath: exe.path) else { return }
        let p = Process()
        p.executableURL = exe
        var env = ProcessInfo.processInfo.environment
        env["COZY_HARNESS_ROOT"] = res.path
        env["PORT"] = port
        env["COZY_HARNESS_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        p.environment = env
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        do { try p.run(); server = p } catch { NSLog("cozy-harness: failed to start server: \(error)") }
    }

    private func refresh() {
        var req = URLRequest(url: baseURL.appendingPathComponent("api/snapshot"))
        req.timeoutInterval = 1.5
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            let counts = data.flatMap(Self.parse) ?? Counts()
            DispatchQueue.main.async {
                self?.show(counts)
                if counts.online, self?.themes.isEmpty == true { self?.loadThemes() }
            }
        }.resume()
    }

    private func fetchCountsSync() -> Counts {
        let sem = DispatchSemaphore(value: 0)
        var result = Counts()
        var req = URLRequest(url: baseURL.appendingPathComponent("api/snapshot"))
        req.timeoutInterval = 0.8
        URLSession.shared.dataTask(with: req) { data, _, _ in
            if let d = data, let c = Self.parse(d) { result = c }
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 1.0)
        return result
    }

    static func parse(_ data: Data) -> Counts? {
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
            button.toolTip = "Cozy Harness server is not running"
            return
        }
        if Pref.titleStyle == "working" {
            // Short form; still flags approvals so they are never missed.
            button.title = c.waiting > 0 ? "🍳\(c.working) ❓\(c.waiting)" : "🍳\(c.working)"
        } else {
            button.title = "❓\(c.waiting)  🍳\(c.working)  ✅\(c.done)"
        }
        button.toolTip = "대기(승인 필요) \(c.waiting) · 진행 중 \(c.working) · 완료 \(c.done)\n우클릭: 테마·이름표·주문표·소리"
        if updateTitleOnly { return }
        if c.waiting > lastWaiting && Pref.sound { NSSound(named: "Glass")?.play() }
        lastWaiting = c.waiting
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
