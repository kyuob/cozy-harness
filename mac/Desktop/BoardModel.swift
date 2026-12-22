import AppKit
import SwiftUI
import UniformTypeIdentifiers

@MainActor final class BoardModel: ObservableObject {
    @Published private(set) var roots: [BoardRoot]
    @Published private(set) var selected: BoardRoot?
    @Published var problem: String?
    @Published private(set) var snapshot: BoardSnapshot?
    @Published private(set) var loading = false
    @Published var area: BoardArea = .overview
    private var timer: Timer?
    private var dailyTimer: Timer?
    private var dailyJob: Task<Void,Never>?
    private var sampled: [UUID:String] = [:]
    private var visible = false
    var monitor: MonitorFile? {
        selected.flatMap { report(for:$0.id) }
    }
    private func report(for id: UUID) -> MonitorFile? {
        return defaults.data(forKey:"monitor-" + id.uuidString).flatMap { try? JSONDecoder().decode(MonitorFile.self,from:$0) }
    }
    func monitorFile(disconnect: Bool = false) {
        guard let id = selected?.id else { return }
        let key = "monitor-" + id.uuidString
        if disconnect { defaults.removeObject(forKey:key) }
        else {
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.json]
            panel.message = tr("이 작업공간에서 사용할 서비스 상태 보고서를 선택하세요.","Choose the service report for this workspace.")
            guard panel.runModal() == .OK, let url = panel.url else { return }
            do {
                let file = try MonitorFile(url)
                guard let data = file.load() else { throw BoardFailure.invalid }
                _ = try JSONDecoder().decode(ServiceReport.self,from:data)
                defaults.set(try JSONEncoder().encode(file),forKey:key)
            } catch {
                problem = tr("서비스 상태 보고서를 확인하세요.","Choose a readable service report.")
                return
            }
        }
        refresh()
    }
    private var job: Task<BoardSnapshot,Error>?
    private var generation = UUID()
    private let defaults: UserDefaults
    private let historyFolder: @Sendable () throws -> URL

    init(defaults: UserDefaults = .standard, historyFolder: @escaping @Sendable () throws -> URL = { try BoardHistory.directory() }) {
        self.historyFolder = historyFolder
        self.defaults = defaults
        let saved = defaults.data(forKey: "boardRoots").flatMap { try? JSONDecoder().decode([BoardRoot].self, from: $0) } ?? []
        roots = saved
        selected = saved.first { $0.id.uuidString == defaults.string(forKey:"boardSelection") } ?? saved.first
    }

    static func skill(in bundle: Bundle) -> URL? {
        guard let base = bundle.resourceURL else { return nil }
        let dir = base.appendingPathComponent("cozy-dashboard-builder")
        return FileManager.default.fileExists(atPath:dir.appendingPathComponent("SKILL.md").path) ? dir : nil
    }
    func exportSkill(_ source: URL) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.message = tr("스킬 사본을 저장할 폴더를 선택하세요.","Choose a folder for your copy of the skill.")
        guard panel.runModal() == .OK, let parent = panel.url else { return }
        let target = parent.appendingPathComponent(source.lastPathComponent)
        do {
            try Self.copySkill(source,to:target)
            problem = nil
            NSWorkspace.shared.activateFileViewerSelecting([target])
        } catch {
            problem = tr("폴더 이름이 겹치거나 저장 권한이 없습니다. 다른 위치를 선택하세요.",
                         "Folder already exists or cannot be written. Choose a different location.")
        }
    }
    static func copySkill(_ source: URL,to target: URL) throws {
        guard !target.resolvingSymlinksInPath().path.hasPrefix(source.resolvingSymlinksInPath().path + "/"),
              !FileManager.default.fileExists(atPath:target.path) else { throw BoardFailure.invalid }
        try FileManager.default.copyItem(at:source,to:target)
    }

    func choose() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = false
        panel.message = tr("신뢰하는 프로젝트 폴더를 선택하세요. 작업 기록과 저장소 상태를 이 Mac에서 읽습니다.",
                           "Choose a trusted project folder. Activity and repository status stay on this Mac.")
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do { try add(url) }
        catch BoardFailure.tooMany { problem = tr("폴더는 32개까지 등록할 수 있어요. 하나를 목록에서 제거하세요.","Remove one of the 32 folders before adding another.") }
        catch BoardFailure.notAllowed { problem = tr("시스템과 개인 설정 폴더를 제외한 프로젝트를 선택하세요.", "Choose a project outside system and private settings folders.") }
        catch { problem = tr("폴더를 열 수 없습니다. 프로젝트 폴더와 접근 권한을 확인하세요.", "Cannot open this folder. Check the project and its permissions.") }
    }
    func add(_ url: URL) throws {
        let new = try BoardRoot(url)
        if let i = roots.firstIndex(where: { $0.device == new.device && $0.inode == new.inode }) {
            roots[i] = try BoardRoot(url, id:roots[i].id)
            save()
            select(roots[i])
            return
        }
        guard roots.count < 32 else { throw BoardFailure.tooMany }
        roots.append(new)
        save()
        select(new)
    }
    private func save() {
        defaults.set(try? JSONEncoder().encode(roots), forKey:"boardRoots")
    }
    func remove() {
        guard let current = selected else { return }
        stop()
        dailyJob?.cancel()
        sampled[current.id] = nil
        defaults.removeObject(forKey:"monitor-" + current.id.uuidString)
        if let dir = try? historyFolder() {
            Task { await BoardRecorder.shared.forget(current,folder:dir) }
        }
        roots.removeAll { $0.id == current.id }
        save()
        select(roots.first)
    }

    // Check the local calendar on launch and after sleep. Scan registered folders
    // serially, and leave the foreground selection and its refresh cycle alone.
    func startDailyRecording() {
        dailyTimer?.invalidate()
        dailyTimer = Timer.scheduledTimer(withTimeInterval:300,repeats:true) { [weak self] _ in
            Task { @MainActor in self?.recordMissingDays() }
        }
        recordMissingDays()
    }
    func stopDailyRecording() {
        dailyTimer?.invalidate()
        dailyJob?.cancel()
    }
    func recordMissingDays() {
        guard dailyJob == nil else { return }
        let day = BoardDay.key(Date())
        let pending = roots.filter { sampled[$0.id] != day && !(visible && selected == $0) }
        guard !pending.isEmpty else { return }
        dailyJob = Task { [weak self] in
            guard let self else { return }
            defer { dailyJob = nil }
            for root in pending {
                guard !Task.isCancelled, BoardDay.key(Date()) == day else { return }
                guard roots.contains(root), !(visible && selected == root) else { continue }
                let monitor = report(for:root.id)
                let folder = historyFolder
                let scan = Task.detached(priority:.background) {
                    let dir = try folder()
                    if try await BoardRecorder.shared.hasToday(root,folder:dir) { return }
                    let data = try BoardSnapshot.read(root,monitor:monitor)
                    try Task.checkCancellation()
                    _ = try await BoardRecorder.shared.record(data,folder:dir,onlyIfMissing:true)
                }
                do {
                    try await withTaskCancellationHandler(operation:{ try await scan.value },onCancel:{ scan.cancel() })
                    if !Task.isCancelled { sampled[root.id] = day }
                } catch { continue }
            }
        }
    }
    func display(_ show: Bool) {
        visible = show
        timer?.invalidate()
        if show {
            refresh()
            timer = Timer.scheduledTimer(withTimeInterval:300,repeats:true) { [weak self] _ in
                Task { @MainActor in if let self, self.visible && !self.loading { self.refresh() } }
            }
        } else { stop() }
    }
    private func stop() {
        generation = UUID()
        job?.cancel()
        job = nil
        loading = false
    }
    func refresh() {
        stop()
        guard visible, let root = selected else { return }
        problem = nil
        loading = true
        let stamp = generation
        let report = monitor
        let folder = historyFolder
        let work = Task.detached(priority:.utility) {
            var data = try BoardSnapshot.read(root,monitor:report)
            try Task.checkCancellation()
            do { data.history = try await BoardRecorder.shared.record(data,folder:folder()) }
            catch { data.historyError = true }
            try Task.checkCancellation()
            return data
        }
        job = work
        Task { [weak self] in
            let result = await work.result
            guard let self, self.generation == stamp else { return }
            self.loading = false
            self.job = nil
            switch result {
            case .success(let data):
                self.snapshot = data
                if !data.historyError { self.sampled[root.id] = BoardDay.key(data.when) }
            case .failure:
                self.snapshot = nil
                self.problem = tr("이 폴더를 읽을 수 없습니다. 위치와 권한을 확인하고 다시 등록하세요.",
                                  "Folder unavailable. Check access and add it again.")
            }
        }
    }

    func select(_ root: BoardRoot?) {
        problem = nil
        selected = root
        snapshot = nil
        if area != .custom || root == nil { area = .overview }
        refresh()
        defaults.set(root?.id.uuidString, forKey: "boardSelection")
    }
}
