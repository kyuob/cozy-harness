// Cozy Harness menu bar app (beta).
// Shows "🍳 working · ❓ waiting" in the menu bar and opens the diorama in a popover.
// Starts the bundled `cozy-harness` server when nothing is listening on 127.0.0.1:4318, and stops it on quit.
import AppKit
import WebKit

let port = ProcessInfo.processInfo.environment["COZY_HARNESS_PORT"] ?? "4318"
let baseURL = URL(string: "http://127.0.0.1:\(port)")!

struct Counts { var working = 0; var waiting = 0; var online = false }

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private let popover = NSPopover()
    private var webView: WKWebView!
    private var server: Process?
    private var timer: Timer?
    private var lastWaiting = 0
    private var sigterm: DispatchSourceSignal?

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "🍳 …"
        statusItem.button?.target = self
        statusItem.button?.action = #selector(onClick(_:))
        statusItem.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])

        let config = WKWebViewConfiguration()
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 560, height: 315), configuration: config)
        let vc = NSViewController()
        vc.view = webView
        popover.contentViewController = vc
        popover.contentSize = NSSize(width: 560, height: 315)
        popover.behavior = .transient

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

    @objc private func onClick(_ sender: NSStatusBarButton) {
        if NSApp.currentEvent?.type == .rightMouseUp {
            let menu = NSMenu()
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
            webView.load(URLRequest(url: baseURL.appendingPathComponent("/").appending(queryItems: [URLQueryItem(name: "compact", value: "1")])))
            popover.show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY)
            popover.contentViewController?.view.window?.makeKey()
        }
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
            DispatchQueue.main.async { self?.show(counts) }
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
        return c
    }

    private func show(_ c: Counts) {
        guard let button = statusItem.button else { return }
        if !c.online {
            button.title = "🍳 off"
            button.toolTip = "Cozy Harness server is not running"
            return
        }
        button.title = c.waiting > 0 ? "🍳 \(c.working) · ❓\(c.waiting)" : "🍳 \(c.working)"
        button.toolTip = "Working \(c.working) · waiting for approval \(c.waiting)"
        if c.waiting > lastWaiting { NSSound(named: "Glass")?.play() }
        lastWaiting = c.waiting
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
