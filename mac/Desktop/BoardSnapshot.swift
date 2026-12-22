import Foundation

enum BoardArea: String, CaseIterable, Identifiable, Sendable {
    case overview, work, repositories, projects, harness, services, timeline, custom
    var id: String { rawValue }
    func navigationTitle(in snapshot: BoardSnapshot?) -> String {
        if self == .custom && snapshot?.hasWidgets != true {
            return tr("위젯 초기 설정","Widget setup")
        }
        return title
    }
    var title: String {
        switch self {
        case .overview: return tr("한눈에 보기","Overview")
        case .work: return tr("작업 흐름","Workflow")
        case .repositories: return tr("저장소","Repositories")
        case .projects: return tr("프로젝트","Projects")
        case .harness: return tr("하네스","Harness")
        case .services: return tr("서비스","Services")
        case .timeline: return tr("활동 기록","History")
        case .custom: return tr("내 위젯","My widgets")
        }
    }
    var symbol: String {
        switch self {
        case .overview: return "square.grid.2x2"
        case .work: return "checklist"
        case .repositories: return "externaldrive"
        case .projects: return "folder"
        case .harness: return "wrench.and.screwdriver"
        case .services: return "waveform.path.ecg"
        case .timeline: return "clock"
        case .custom: return "slider.horizontal.3"
        }
    }
}
enum BoardTone: String, Sendable { case normal, good, watch, bad, unknown }
struct BoardCard: Identifiable, Sendable {
    let id: String
    let area: BoardArea
    let label: String
    let value: String
    let note: String
    let tone: BoardTone
    var count: Int?
    var fraction: Double?
}
struct BoardRow: Identifiable, Sendable {
    var id = UUID()
    let area: BoardArea
    let name: String
    let detail: String
    var tone: BoardTone = .normal
    var date: Date?
}
struct BoardSnapshot: Sendable {
    let root: BoardRoot
    let when: Date
    var cards: [BoardCard] = []
    var hasWidgets: Bool { cards.contains { $0.area == .custom } }
    var rows: [BoardRow] = []
    var partial = false
    private(set) var incomplete = Set<String>()
    var history: [BoardDay] = []
    var historyError = false
    var serviceTotal: Int?
    mutating func add(_ id: String, _ area: BoardArea, _ label: String, _ n: Int, _ note: String,
                      _ tone: BoardTone = .normal) {
        cards.append(BoardCard(id:id,area:area,label:label,value:String(n),note:note,tone:tone,count:n))
    }

    // Keep the observed counts and coverage visible. Only complete totals can be sampled or compared.
    mutating func finishSection(_ files: BoardFiles, _ ids: String...) {
        guard files.takePartial() else { return }
        partial = true
        incomplete.formUnion(ids)
    }

    static func read(_ root: BoardRoot, monitor: MonitorFile? = nil, now: Date = Date()) throws -> Self {
        let files = try BoardFiles(root)
        var result = Self(root:root,when:now)
        let projects = files.children()
        result.add("projects",.projects,tr("프로젝트 폴더","Project folders"),projects.count,root.name)
        result.finishSection(files,"projects")
        for project in projects {
            let stamp = files.info(project,folder:true).map { Date(timeIntervalSince1970: Double($0.st_mtimespec.tv_sec)) }
            let old = stamp.map { now.timeIntervalSince($0) > 90*86400 } ?? false
            result.rows.append(BoardRow(area:.projects,name:project,
                detail: old ? tr("폴더 변경이 오래됨 · 보관 검토","Old folder timestamp · review for archive") : tr("폴더 수정일","Folder modification date"),
                tone:old ? .watch : .normal,date:stamp))
        }
        result.workflow(files,projects:projects,goalFiles:try BoardFiles(root,forGoals:true))
        result.harness(files)
        result.finishSection(files,"skills")
        result.widgets(files)
        result.finishSection(files)
        result.repositories(files)
        result.finishSection(files,"changes","ahead","missing")
        result.services(files,external:monitor)
        result.finishSection(files,"services","serviceTotal")
        result.rows.sort { ($0.date ?? .distantPast) > ($1.date ?? .distantPast) }
        try Task.checkCancellation()
        return result
    }
}
