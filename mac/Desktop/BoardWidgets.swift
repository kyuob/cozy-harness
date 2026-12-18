import Foundation

struct BoardWidget: Decodable {
    struct Layout: Decodable {
        let version: Int
        let widgets: [BoardWidget]
    }
    enum Kind: String, Decodable { case status, number }
    enum Direction: String, Decodable { case above, below }
    let title: String
    let type: Kind
    let source: String
    let field: String
    let target: Int?
    let direction: Direction?

    static let layout = ".cozy/dashboard.json"

    static func parse(_ data: Data) throws -> [BoardWidget] {
        let config = try JSONDecoder().decode(Layout.self,from:data)
        guard config.version == 1, config.widgets.count <= 16,
              Set(config.widgets.map(\.title)).count == config.widgets.count,
              let obj = try JSONSerialization.jsonObject(with:data) as? [String:Any],
              Set(obj.keys) == ["version","widgets"],let items = obj["widgets"] as? [[String:Any]]
        else { throw BoardFailure.invalid }
        for (item,w) in zip(items,config.widgets) {
            guard Set(item.keys).isSubset(of:["title","type","source","field","target","direction"]),
                  !item.values.contains(where:{ $0 is NSNull }),
                  w.title == w.title.trimmingCharacters(in:.whitespacesAndNewlines),
                  (1...40).contains(w.title.unicodeScalars.count),
                  w.title.range(of:#"[<>:/\\\p{Cc}\p{Cf}]"#, options:.regularExpression) == nil,
                  w.source.range(of:#"\Adata/[A-Za-z][A-Za-z0-9_-]{0,47}\.json\z"#,options:.regularExpression) != nil,
                  w.field.range(of:#"\A[A-Za-z][A-Za-z0-9_-]{0,47}(\.[A-Za-z][A-Za-z0-9_-]{0,47}){0,4}\z"#,options:.regularExpression) != nil,
                  (0...1_000_000_000).contains(w.target ?? 0),
                  w.type != .status || w.target == nil,
                  w.direction == nil || w.target != nil else { throw BoardFailure.invalid }
        }
        return config.widgets
    }

    func card(_ sourceData: Any?, index: Int) -> BoardCard {
        let id = "widget-\(index)"
        let missing = BoardCard(id:id,area:.custom,label:title,value:"—",note:tr("데이터를 확인하세요","Check the source data"),tone:.unknown)
        guard var value = sourceData else { return missing }
        for key in field.split(separator:".") {
            guard let child = (value as? [String:Any])?[String(key)] else { return missing }
            value = child
        }
        if let status = value as? String, type == .status, target == nil {
            let label: String, tone: BoardTone
            switch status {
            case "ok": label = tr("정상","Online"); tone = .good
            case "fail": label = tr("장애","Down"); tone = .bad
            case "unknown": label = tr("미확인","Unknown"); tone = .unknown
            default: return missing
            }
            return BoardCard(id:id,area:.custom,label:title,value:label,note:BoardArea.custom.title,tone:tone)
        }
        guard let raw = value as? NSNumber, CFGetTypeID(raw) != CFBooleanGetTypeID(),
              let n = value as? Int, (0...1_000_000_000).contains(n), type == .number else { return missing }
        var note = BoardArea.custom.title
        var tone = BoardTone.normal
        if let target {
            let below = direction == .below
            note = tr("목표 ","Target ") + (below ? "≤ " : "≥ ") + String(target)
            tone = (below ? n <= target : n >= target) ? .good : .watch
        }
        return BoardCard(id:id,area:.custom,label:title,value:String(n),note:note,tone:tone,count:n)
    }
}

extension BoardSnapshot {
    mutating func widgets(_ fs: BoardFiles) {
        guard fs.info(".cozy",folder:true) != nil, fs.exists(".cozy","dashboard.json") else { return }
        guard let data = fs.data(BoardWidget.layout,limit:32768),let items = try? BoardWidget.parse(data) else {
            rows.append(BoardRow(area:.custom,name:tr("위젯을 표시할 수 없습니다","Unable to display widgets"),
                                 detail:tr("구성 형식과 위젯 이름을 확인한 뒤 새로고침하세요.","Review the layout and titles, then refresh."),tone:.watch))
            return
        }
        var sources: [String:Any] = [:]
        for item in items where sources[item.source] == nil {
            if let bytes = fs.data(".cozy/"+item.source,limit:65536),
               let source = try? JSONSerialization.jsonObject(with:bytes) {
                sources[item.source] = source
            } else { sources[item.source] = NSNull() }
        }
        for (i,item) in items.enumerated() { cards.append(item.card(sources[item.source],index:i)) }
    }
}
