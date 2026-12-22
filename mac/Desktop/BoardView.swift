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
                            Text(item.navigationTitle(in:model.snapshot)).fontWeight(model.area == item ? .semibold : .regular)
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
                        Text(model.area.navigationTitle(in:model.snapshot)).font(.title2.bold())
                        Text(model.selected?.path ?? tr("이 Mac에서만 수집합니다.","Collected on this Mac only."))
                            .lineLimit(1).truncationMode(.middle).font(.caption).foregroundStyle(.secondary)
                            .help(model.selected?.path ?? "")
                    }
                    Spacer()
                    if model.selected != nil && model.area != .custom {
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
                                Label(tr("일부 항목을 읽지 못해 확인된 수치만 기록합니다.","Some items were unavailable. Only verified totals are recorded."),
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
                        Text(model.area == .custom
                             ? tr("위젯을 추가할 프로젝트 폴더를 선택하세요.\n폴더를 열면 설정 방법을 안내해 드려요.",
                                  "Choose the project folder for your widgets.\nSetup instructions will appear here.")
                             : tr("선택한 폴더에서 작업, 저장소와 도구 상태를 읽습니다.\n에이전트가 실행 중이 아니어도 사용할 수 있어요.",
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

    private var widgetGuide: some View {
        VStack(alignment:.leading,spacing:12) {
            if model.snapshot?.hasWidgets != true {
                Text(tr("프로젝트에 맞는 위젯 만들기","Set up your first widget"))
                    .font(.title3.bold())
                Text(tr("기본 대시보드는 바로 쓸 수 있어요. 더 보고 싶은 정보가 있다면 아래 순서로 추가하세요.",
                        "Your dashboard is ready. Follow these steps to add your own metrics."))
                    .foregroundStyle(.secondary)
            }
            if let url = skillURL {
                setupStep(1, tr("설정 스킬 저장하기","Save the setup skill"),
                          tr("스킬은 위젯 설정 방법이 담긴 폴더예요. 저장하면 Finder에서 바로 찾을 수 있어요.",
                             "Finder shows the saved folder of instructions for your AI agent.")) {
                    Button(tr("스킬 저장…","Save skill…")) { model.exportSkill(url) }
                }
                Divider()
                setupStep(2, tr("에이전트에게 요청하기","Ask your agent"),
                          tr("Codex나 Claude Code에서 같은 프로젝트를 여세요. 스킬 폴더를 첨부하거나 경로를 알려 주세요. 복사한 요청문에 보고 싶은 항목을 덧붙여 보내세요.",
                             "Open this project in Codex or Claude Code. Share the skill folder or its path. Paste the prompt, add what you want to track and send it.")) {
                    Button(copied ? tr("복사 완료","Copied") : tr("요청문 복사","Copy prompt")) {
                        let prompt = tr("첨부한 Cozy Dashboard Builder 스킬에 따라 이 프로젝트의 로컬 요약 자료로 위젯을 만들어 줘. 원하는 지표나 자료 위치가 불분명하면 먼저 물어봐 줘. 기존 설정을 보존하고, 외부 전송이나 명령 실행 없이 누락된 자료는 알려 줘.",
                                        "Use the attached Cozy Dashboard Builder skill to configure widgets from existing local summaries in this project. Ask me if the metric or source is unclear. Preserve existing settings, skip external transfers and commands, and report missing inputs.")
                        let clipboard = NSPasteboard.general
                        clipboard.clearContents()
                        copied = clipboard.setString(prompt,forType:.string)
                        if !copied { model.problem = tr("요청문을 다시 복사해 주세요.","Please try copying the prompt again.") }
                    }
                    .task(id:copied) {
                        guard copied else { return }
                        try? await Task.sleep(for:.seconds(2))
                        if !Task.isCancelled { copied = false }
                    }
                }
                Text(tr("예시   “최근 테스트 결과에서 실패한 테스트 수를 보여 줘.”",
                        "Example   “Show how many tests failed in the latest test report.”"))
                    .font(.callout).textSelection(.enabled).padding(.leading,34)
                Divider()
                setupStep(3, tr("위젯 확인하기","View your widgets"),
                          tr("에이전트가 설정을 저장한 뒤 새로고침하면 ‘내 위젯’과 ‘한눈에 보기’에 표시돼요.",
                             "After your agent saves, refresh to see My widgets and Overview.")) {
                    Button(tr("새로고침","Refresh")) { model.refresh() }.disabled(model.loading)
                }
            } else {
                Text(tr("스킬을 찾을 수 없습니다. 배포 파일에서 앱을 다시 복사하세요.",
                        "Skill unavailable. Restore the app from the download.")).foregroundStyle(.orange)
            }
        }
        .fixedSize(horizontal:false,vertical:true).padding(16).frame(maxWidth:.infinity,alignment:.leading)
        .background(accent.opacity(0.08),in:RoundedRectangle(cornerRadius:14))
        .onDisappear { copied = false }
    }

    private func setupStep<Action: View>(_ number: Int, _ title: String, _ detail: String,
                                         @ViewBuilder action: () -> Action) -> some View {
        HStack(alignment:.top,spacing:10) {
            Text(String(number)).font(.callout.bold()).foregroundStyle(accent)
                .frame(width:24,height:24).background(accent.opacity(0.14),in:Circle())
            VStack(alignment:.leading,spacing:5) {
                HStack {
                    Text(title).font(.headline)
                    Spacer(minLength:6)
                    action()
                }
                Text(detail).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
            }
        }
    }

    @ViewBuilder private func contents(_ data: BoardSnapshot) -> some View {
        let area = model.area
        let overview = area == .overview
        let cards = data.cards.filter { overview || $0.area == area }
        let rows = data.rows.filter { $0.area == area || (overview && ($0.tone == .watch || $0.tone == .bad)) }
        if area == .custom {
            if data.hasWidgets {
                DisclosureGroup(tr("위젯 추가 및 변경 방법","How to add or edit widgets")) {
                    widgetGuide.padding(.top,8)
                }.id(data.root.id)
            } else {
                widgetGuide.id(data.root.id)
            }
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
                                .foregroundStyle(card.id == "disk" && card.tone != .normal ? card.tone.color : Color.primary)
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
