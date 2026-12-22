import Foundation

struct BoardDay: Codable, Sendable {
    let day: String
    static func key(_ date: Date) -> String {
        var calendar = Calendar(identifier:.gregorian)
        calendar.timeZone = .current
        let c = calendar.dateComponents([.year,.month,.day],from:date)
        return String(format:"%04d-%02d-%02d",c.year ?? 0,c.month ?? 0,c.day ?? 0)
    }
    let values: [String:Int]
}

actor BoardRecorder {
    static let shared = BoardRecorder()
    func hasToday(_ root: BoardRoot, folder: URL) throws -> Bool {
        try Task.checkCancellation()
        let today = BoardDay.key(Date())
        return try BoardHistory(location:folder).load(root).contains { $0.day == today && !$0.values.isEmpty }
    }
    func record(_ data: BoardSnapshot, folder: URL, onlyIfMissing: Bool = false) throws -> [BoardDay] {
        try Task.checkCancellation()
        if onlyIfMissing, try hasToday(data.root,folder:folder) { return [] }
        return try BoardHistory(location:folder).merge(data)
    }
    func forget(_ root: BoardRoot, folder: URL) {
        let fm = FileManager.default
        guard (try? fm.attributesOfItem(atPath:folder.path)[.type] as? FileAttributeType) == .typeDirectory else { return }
        let path = BoardHistory(location:folder).url(root)
        for file in [path, path.appendingPathExtension("damaged")] {
            if (try? fm.attributesOfItem(atPath:file.path)[.type] as? FileAttributeType) == .typeRegular {
                try? fm.removeItem(at:file)
            }
        }
    }
}

struct BoardHistory {
    let location: URL
    static func directory() throws -> URL {
        let base = try FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
        return base.appendingPathComponent("CozyHarnessHistory",isDirectory:true)
    }
    func url(_ root: BoardRoot) -> URL { location.appendingPathComponent(root.id.uuidString + ".json") }

    func load(_ root: BoardRoot) throws -> [BoardDay] {
        let fm = FileManager.default
        try fm.createDirectory(at:location,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        guard try fm.attributesOfItem(atPath:location.path)[.type] as? FileAttributeType == .typeDirectory else { throw BoardFailure.invalid }
        let path = url(root)
        var days: [BoardDay] = []
        if fm.fileExists(atPath:path.path) {
            let attrs = try fm.attributesOfItem(atPath:path.path)
            guard attrs[.type] as? FileAttributeType == .typeRegular,
                  (attrs[.referenceCount] as? Int) == 1 else { throw BoardFailure.invalid }
            if (attrs[.size] as? Int ?? Int.max) <= 131072,
               let bytes = try? Data(contentsOf:path),
               let decoded = try? JSONDecoder().decode([BoardDay].self,from:bytes) {
                days = decoded
            } else {
                let copy = path.appendingPathExtension("damaged")
                if !fm.fileExists(atPath:copy.path) { try fm.moveItem(at:path,to:copy) }
            }
        }
        return days
    }

    func merge(_ snapshot: BoardSnapshot) throws -> [BoardDay] {
        let fm = FileManager.default
        let path = url(snapshot.root)
        var days = try load(snapshot.root)
        let cal = Calendar.current
        let today = cal.startOfDay(for:snapshot.when)
        let earliest = cal.date(byAdding:.day,value:-30,to:today) ?? today
        let start = BoardDay.key(earliest), current = BoardDay.key(today)
        var unique = [String:BoardDay]()
        for day in days where day.day >= start && day.day <= current { unique[day.day] = day }
        let previous = unique.removeValue(forKey:current)?.values ?? [:]
        days = unique.values.sorted { $0.day < $1.day }
        // A complete scan replaces its section, including cards that have disappeared.
        var values = previous.filter { snapshot.incomplete.contains($0.key) }
        for c in snapshot.cards where c.area != .custom && !snapshot.incomplete.contains(c.id) {
            // A report that is too old supplies neither side of a new service ratio.
            if c.id == "services" && c.count == nil {
                values["services"] = previous["services"]
                values["serviceTotal"] = previous["serviceTotal"]
                continue
            }
            guard let count = c.count else { continue }
            if c.id == "services" { values["serviceTotal"] = snapshot.serviceTotal }
            values[c.id] = count
        }
        if !values.isEmpty {
            days.append(BoardDay(day:current,values:values))
            days = Array(days.suffix(31))
        }
        if previous == values { return days }
        let encoded = try JSONEncoder().encode(days)
        try encoded.write(to:path,options:.atomic)
        try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:path.path)
        return days
    }
}

extension BoardSnapshot {
    func change(_ card: BoardCard, days: Int) -> Int? {
        guard !incomplete.contains(card.id), let value = card.count,
              let past = Calendar.current.date(byAdding:.day,value:-days,to:when),
              let base = history.first(where: { $0.day == BoardDay.key(past) && (card.id != "services" || $0.values["serviceTotal"] == serviceTotal) })?.values[card.id],
              base >= 0 && value >= 0 else { return nil }
        return value - base
    }
    func trend(_ card: BoardCard, days: Int) -> [Int?] {
        let cal = Calendar.current
        return (0..<days).reversed().map { index in
            guard let date = cal.date(byAdding:.day,value:-index,to:when) else { return nil }
            return history.first { $0.day == BoardDay.key(date) && (card.id != "services" || $0.values["serviceTotal"] == serviceTotal) }?.values[card.id]
        }
    }
}
