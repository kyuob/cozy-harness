import SwiftUI

extension BoardTone {
    var color: Color {
        switch self {
        case .normal: return .secondary
        case .good: return .green
        case .watch: return .orange
        case .bad: return .red
        case .unknown: return .secondary
        }
    }
}

struct BoardView: View {
    @ObservedObject var model: BoardModel
    let skillURL: URL?
    @State private var confirm = false
    @State private var days = 7
    @State private var copied = false
    @State private var metric = "projects"
    @Environment(\.colorScheme) var scheme
    var accent: Color { scheme == .dark ? Color(red:0.41,green:0.84,blue:0.72) : mint }
    var body: some View {
        HStack(spacing:0) {
            VStack(alignment:.leading,spacing:5) {
                Text(tr("작업공간","WORKSPACE")).font(.caption.bold()).foregroundStyle(.secondary)
                Menu {
                    ForEach(model.roots) { root in
                        Button(root.path) { model.select(root) }
                    }
                    Divider()
                    Button(tr("폴더 추가…","Add folder…")) { model.choose() }
                    if model.selected != nil {
                        Button(tr("목록에서 제거…","Forget folder…")) { confirm = true }
                    }
                } label: {
                    Text(model.selected?.name ?? tr("폴더 선택","Choose folder")).lineLimit(1)
                }.padding(.bottom,15)
                ForEach(BoardArea.allCases) { item in
                    Button { model.area = item } label: {
                        HStack(spacing:10) {
                            Image(systemName:item.symbol).frame(width:20)
                            Text(item.title).fontWeight(model.area == item ? .semibold : .regular)
                            Spacer()
                        }.padding(.horizontal,10).frame(height:32)
                            .foregroundStyle(model.area == item ? accent : Color.primary)
                            .background(model.area == item ? accent.opacity(0.13) : Color.clear, in:RoundedRectangle(cornerRadius:8))
                            .contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
                Spacer(minLength:6)
                Button { model.choose() } label: {
                    Label(tr("폴더 추가","Add folder"),systemImage:"folder.badge.plus")
                }.buttonStyle(.plain).foregroundStyle(accent)
            }.padding(14).frame(width:186).frame(maxHeight:.infinity)
            Divider()
            VStack(spacing:0) {
                HStack(spacing:12) {
                    VStack(alignment:.leading,spacing:4) {
                        Text(model.area.title).font(.title2.bold())
                        Text(model.selected?.path ?? tr("이 Mac에서만 수집합니다.","Collected on this Mac only."))
                            .lineLimit(1).truncationMode(.middle).font(.caption).foregroundStyle(.secondary)
                            .help(model.selected?.path ?? "")
                    }
                    Spacer()
                    if model.selected != nil {
                        Picker("",selection:$days) {
                            ForEach([7,14,30],id:\.self) { d in Text(tr("\(d)일","\(d)d")).tag(d) }
                        }.labelsHidden().pickerStyle(.segmented).frame(width:150)
                    }
                    if model.loading { ProgressView().controlSize(.small) }
                    else if let s = model.snapshot { Text(s.when,style:.time).font(.caption).foregroundStyle(.secondary) }
                    Button { model.refresh() } label: { Image(systemName:"arrow.clockwise") }
                        .disabled(model.selected == nil || model.loading).help(tr("새로고침","Refresh"))
                }.padding(20)
                Divider()
                if let problem = model.problem {
                    Text(problem).foregroundStyle(.orange).padding(10).frame(maxWidth:.infinity)
                }
                if let data = model.snapshot {
                    ScrollView {
                        LazyVStack(alignment:.leading,spacing:14) {
                            if data.partial {
                                Label(tr("일부 폴더나 파일이 제외되어 집계가 불완전할 수 있어요.","Some files or folders were skipped. Totals may be incomplete."),
                                      systemImage:"info.circle").foregroundStyle(.secondary).font(.callout)
                            }
                            contents(data)
                        }.padding(20)
                    }.id(model.area)
                } else {
                    VStack(spacing:14) {
                        Image(systemName:"folder.badge.gearshape").font(.system(size:46,weight:.light)).foregroundStyle(accent)
                        Text(model.loading ? tr("작업공간을 살펴보고 있어요","Reading workspace") :
                                tr("프로젝트 폴더에서 시작하세요","Start with a project folder")).font(.title2.bold())
                        Text(tr("선택한 폴더에서 작업, 저장소와 도구 상태를 읽습니다.\n에이전트가 실행 중이 아니어도 사용할 수 있어요.",
                                "Review tasks, repositories and tools in the folder you choose.\nNo running agent is required."))
                            .multilineTextAlignment(.center).foregroundStyle(.secondary)
                        if !model.loading {
                            Button(tr("폴더 선택…","Choose folder…")) { model.choose() }
                                .controlSize(.large).buttonStyle(.borderedProminent).tint(mint)
                        }
                    }.padding().frame(maxWidth:.infinity,maxHeight:.infinity)
                }
            }.frame(maxWidth:.infinity,maxHeight:.infinity)
                .background(Color(nsColor:.controlBackgroundColor).opacity(0.58))
        }.background(Color(nsColor:.windowBackgroundColor))
            .environment(\.locale,Locale(identifier:korean ? "ko_KR" : "en_US"))
            .alert(tr("목록에서 제거할까요?","Forget this workspace?"),isPresented:$confirm) {
                Button(tr("취소","Cancel"),role:.cancel) {}
                Button(tr("제거","Forget"),role:.destructive) { model.remove() }
            } message: { Text(tr("앱의 추세 기록도 지워집니다. 프로젝트 파일은 그대로 유지됩니다.","This clears local trends. Project files stay in place.")) }
    }

    @ViewBuilder private func contents(_ data: BoardSnapshot) -> some View {
        let area = model.area
        let overview = area == .overview
        let cards = data.cards.filter { overview || $0.area == area }
        let rows = data.rows.filter { $0.area == area || (overview && ($0.tone == .watch || $0.tone == .bad)) }
        if area == .custom {
            VStack(alignment:.leading,spacing:8) {
                Label(tr("내 프로젝트에 맞게 구성하기","Make it yours"),systemImage:"slider.horizontal.3").font(.headline)
                Text(tr("에이전트에게 표시할 지표와 로컬 자료 위치를 알려 주세요. 구성을 저장한 뒤 새로고침하면 이곳에 나타납니다.",
                        "Tell your agent which metrics and local data to use. Refresh after saving the layout."))
                    .foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                if let url = skillURL {
                    HStack {
                        Button(tr("스킬 사본 저장…","Save skill copy…")) { model.exportSkill(url) }
                        Button(copied ? tr("복사됨","Copied") : tr("요청문 복사","Copy prompt")) {
                            let prompt = tr("첨부한 Cozy Dashboard Builder 스킬을 읽고 이 프로젝트에서 이미 수집하는 로컬 요약을 이용해 내 위젯을 구성해 줘. 기존 설정을 보존하고, 외부 전송이나 명령 실행 없이 누락된 지표는 알려 줘.",
                                            "Use the attached Cozy Dashboard Builder skill to configure widgets from existing local summaries in this project. Preserve existing settings, skip external transfers and commands, and report missing inputs.")
                            let clipboard = NSPasteboard.general
                            clipboard.clearContents()
                            copied = clipboard.setString(prompt,forType:.string)
                        }
                    }
                    Text(tr("스킬 폴더와 복사한 요청문을 사용하는 에이전트에게 직접 전달하세요.",
                            "Give the skill folder and copied prompt to your agent.")).font(.caption).foregroundStyle(.secondary)
                } else {
                    Text(tr("스킬을 찾을 수 없습니다. 배포 파일에서 앱을 다시 복사하세요.",
                            "Skill unavailable. Restore the app from the download.")).foregroundStyle(.orange)
                }
            }.padding(16).frame(maxWidth:.infinity,alignment:.leading).background(accent.opacity(0.08),in:RoundedRectangle(cornerRadius:14))
        }
        if area == .services {
            HStack {
                Button(tr("상태 보고서 연결…","Connect report…")) { model.monitorFile() }
                if let file = model.monitor {
                    Text(URL(fileURLWithPath:file.path).lastPathComponent).lineLimit(1).help(file.path)
                    Button(tr("연결 해제","Disconnect")) { model.monitorFile(disconnect:true) }
                }
            }
            Text(tr("감시 도구의 JSON 보고서를 읽습니다. 앱에서 서비스를 시작하거나 중지하지 않습니다.",
                    "Reads a JSON report from your monitor. Services stay under your control.")).font(.callout).foregroundStyle(.secondary)
        }
        if data.historyError {
            Text(tr("기록을 저장하지 못했습니다. 디스크와 접근 권한을 확인하세요.","Couldn’t save history. Check disk access.")).foregroundStyle(.orange)
        }
        if area == .timeline { trend(data) }
        if !cards.isEmpty {
            LazyVGrid(columns:[GridItem(.adaptive(minimum:215),spacing:12)],spacing:12) {
                ForEach(cards) { card in
                    Button { model.area = card.area } label: {
                        VStack(alignment:.leading,spacing:8) {
                            HStack {
                                Image(systemName:card.area.symbol).foregroundStyle(accent)
                                Text(card.label).font(.headline).lineLimit(1)
                                Spacer()
                                Circle().fill(card.tone == .normal ? accent : card.tone.color).frame(width:8,height:8)
                            }
                            Text(card.value).font(.system(size:27,weight:.semibold,design:.rounded)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.65)
                            if let delta = data.change(card,days:days) {
                                Text((delta > 0 ? "+" : "") + String(delta) + tr(" · \(days)일 전 대비"," · vs \(days)d ago"))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            if let ratio = card.fraction { ProgressView(value:ratio).tint(accent) }
                            Text(card.note).font(.caption).foregroundStyle(.secondary).lineLimit(2).help(card.note)
                        }.padding(16).frame(maxWidth:.infinity,minHeight:116,alignment:.topLeading)
                            .background(Color(nsColor:.controlBackgroundColor),in:RoundedRectangle(cornerRadius:14))
                            .overlay(RoundedRectangle(cornerRadius:14).stroke(.secondary.opacity(0.16)))
                            .contentShape(Rectangle())
                    }.buttonStyle(.plain).help(card.label)
                }
            }
        }
        if overview { trend(data) }
        if !rows.isEmpty {
            Text(overview ? tr("확인이 필요해요","Needs attention") : tr("상세 내역","Details")).font(.headline)
            ForEach(rows) { row in
                VStack(alignment:.leading,spacing:6) {
                    HStack {
                        Circle().fill(row.tone.color).frame(width:6,height:6)
                        Text(row.name).fontWeight(.medium).lineLimit(2)
                        Spacer()
                        if let date = row.date { Text(date,style:.date).font(.caption).foregroundStyle(.secondary) }
                    }
                    Text(row.detail).font(.callout).foregroundStyle(.secondary).textSelection(.enabled)
                }
                Divider()
            }
        } else if cards.isEmpty && area != .timeline && area != .custom {
            Label(tr("이 작업공간에는 표시할 항목이 없습니다.","No items found in this workspace."),systemImage:"tray").foregroundStyle(.secondary)
        }
    }
    @ViewBuilder func trend(_ data: BoardSnapshot) -> some View {
        let options = data.cards.filter { $0.area != .custom && $0.count != nil }
        if let card = options.first(where: { $0.id == metric }) ?? options.first {
            let points = data.trend(card,days:days)
            let peak = max(1,points.compactMap { $0 }.max() ?? 1)
            VStack(alignment:.leading,spacing:10) {
                HStack {
                    Text(tr("일별 기록","Daily history")).font(.headline)
                    Spacer()
                    Picker("",selection:Binding(get:{card.id},set:{metric=$0})) {
                        ForEach(options) { Text($0.label).tag($0.id) }
                    }.labelsHidden().frame(width:200)
                }
                HStack(alignment:.bottom,spacing:6) {
                    ForEach(points.indices,id:\.self) { i in
                        VStack(spacing:4) {
                            if let n = points[i] {
                                if days <= 14 { Text(String(n)).font(.caption2) }
                                RoundedRectangle(cornerRadius:3).fill(accent.opacity(i == days-1 ? 1 : 0.55))
                                    .frame(height:max(2,55 * CGFloat(max(0,n)) / CGFloat(peak)))
                            } else {
                                Text("·").foregroundStyle(.secondary)
                            }
                        }.frame(maxWidth:.infinity)
                        .help(points[i].map { String($0) } ?? tr("기록 없음","No sample"))
                    }
                }.frame(height:85,alignment:.bottom)
                HStack {
                    Text(tr("\(days - 1)일 전","\(days - 1)d ago"))
                    Spacer()
                    Text(tr("점은 기록이 없는 날입니다.","Dots indicate missing days."))
                    Spacer()
                    Text(tr("오늘","Today"))
                }.font(.caption).foregroundStyle(.secondary)
            }.padding(16).background(Color(nsColor:.controlBackgroundColor),in:RoundedRectangle(cornerRadius:14))
        }
    }
}
