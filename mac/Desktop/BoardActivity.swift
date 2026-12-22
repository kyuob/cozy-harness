import Foundation

extension BoardSnapshot {
    static func statusTitle(_ status: String) -> String {
        switch status {
        case "complete","completed","done": return tr("완료","Completed")
        case "closed": return tr("종료","Closed")
        case "active","in_progress": return tr("진행 중","In progress")
        case "open": return tr("대기","Open")
        case "blocked": return tr("진행 보류","Blocked")
        case "failed","error": return tr("실패","Failed")
        case "paused": return tr("일시 중지","Paused")
        case "cancelled","canceled": return tr("취소","Cancelled")
        default: return tr("상태 미확인","Unknown status")
        }
    }

    static func timestamp(_ raw: String?) -> Date? {
        guard let raw else { return nil }
        let iso = ISO8601DateFormatter()
        if let value = iso.date(from:raw) { return value }
        iso.formatOptions.insert(.withFractionalSeconds)
        return iso.date(from:raw)
    }

    mutating func workflow(_ files: BoardFiles, projects: [String], goalFiles: BoardFiles) {
        let active = ".ai-state/active"
        let goals = ".ai-state/goals"
        if files.info(active,folder:true) != nil {
            var expired = 0, running = 0
            for file in files.names(active) where file.hasSuffix(".md") && file.lowercased() != "readme.md" {
                guard let text = files.text(active+"/"+file) else { files.markPartial(); continue }
                func field(_ name: String) -> String? {
                    let key = "- "+name+":"
                    return text.split(whereSeparator:\.isNewline).first { $0.hasPrefix(key) }?
                        .dropFirst(key.count).trimmingCharacters(in:.whitespaces)
                }
                guard let status = field("Status"), !["complete","completed","done"].contains(status) else { continue }
                let date = Self.timestamp(field("Updated"))
                let due = (Double(field("Lease hours") ?? "") ?? 24)*3600
                let stale = status == "stale" || (status == "in_progress" && (date.map { when.timeIntervalSince($0) > due } ?? false))
                if stale { expired += 1 }
                else if status == "in_progress" { running += 1 }
                rows.append(BoardRow(area:.work,name:String(file.dropLast(3)),
                                    detail:stale ? tr("작업 잠금 만료","Expired assignment") : Self.statusTitle(status),
                                    tone:stale || status == "blocked" ? .watch : .normal,date:date))
            }
            add("running",.work,tr("작업 중인 담당자","Active assignments"),running,
                tr("만료된 잠금","Expired locks") + " \(expired)",expired > 0 ? .watch : .normal)
        }
        finishSection(files,"running")
        if goalFiles.info(goals,folder:true) != nil {
            var finished = 0, total = 0, stale = 0, week = 0
            let iso = ISO8601DateFormatter(), fractional = ISO8601DateFormatter()
            fractional.formatOptions.insert(.withFractionalSeconds)
            let names = goalFiles.names(goals,limit:BoardFiles.goalLimit,folders:true)
            let listingComplete = !goalFiles.partial
            for name in names {
                guard !Task.isCancelled else { return }
                guard let data = goalFiles.data(goals+"/"+name+"/goal.json"),
                      let obj = try? JSONSerialization.jsonObject(with:data) as? [String:Any],
                      let status = obj["status"] as? String, !status.isEmpty else { goalFiles.markPartial(); continue }
                let date = ["completed_at","updated_at","created_at"].lazy.compactMap { key -> Date? in
                    guard let raw = obj[key] as? String else { return nil }
                    return iso.date(from:raw) ?? fractional.date(from:raw)
                }.first
                let complete = ["complete","completed","done"].contains(status)
                let old = ["active","in_progress","open"].contains(status) && (date.map { when.timeIntervalSince($0) > 604800 } ?? false)
                total += 1
                if complete {
                    finished += 1
                    if let date, (0...604800).contains(when.timeIntervalSince(date)) { week += 1 }
                }
                if old { stale += 1 }
                let detail = old ? tr("7일 넘게 변경 없음","Inactive for over 7 days") : Self.statusTitle(status)
                rows.append(BoardRow(area:.timeline,name:name,detail:detail,tone:complete ? .good : old ? .watch : .normal,date:date))
                if !complete && status != "closed" {
                    rows.append(BoardRow(area:.work,name:name,detail:detail,tone:old ? .watch : .normal,date:date))
                }
            }
            let coverage = listingComplete ? "\(total)/\(names.count)" : "\(total)"
            let note = goalFiles.partial
                ? tr("확인한 목표 \(coverage) · 최근 7일 \(week)","Checked \(coverage) · \(week) this week")
                : tr("전체 \(total) · 최근 7일 \(week)","Of \(total) · \(week) this week")
            add("goals",.work,tr("완료한 목표","Goals completed"),finished,note)
            if total > 0 { cards[cards.count-1].fraction = Double(finished)/Double(total) }
            if stale > 0 { add("stale",.work,tr("멈춘 목표","Stale goals"),stale,tr("7일 넘게 변경 없음","Inactive for over 7 days"),.watch) }
        }
        finishSection(goalFiles,"goals","stale")
        if incomplete.contains("projects") { files.markPartial() }
        var open = 0, done = 0, sources = 0
        for dir in [""] + projects where !Task.isCancelled {
            for filename in files.names(dir) {
                let upper = filename.uppercased()
                guard upper.hasSuffix(".MD"),["TODO","TASKS","ROADMAP","BACKLOG","PROGRESS","STATUS"].contains(where:upper.hasPrefix) else { continue }
                let p = dir.isEmpty ? filename : dir+"/"+filename
                guard let body = files.text(p) else { files.markPartial(); continue }
                sources += 1
                var todo = 0, checked = 0, code = false
                for raw in body.split(whereSeparator:\.isNewline) {
                    let line = raw.trimmingCharacters(in:.whitespaces).lowercased()
                    if line.hasPrefix("```") || line.hasPrefix("~~~") { code.toggle(); continue }
                    if code { continue }
                    if ["- [ ]","* [ ]"].contains(line) || line.hasPrefix("- [ ] ") || line.hasPrefix("* [ ] ") { todo += 1 }
                    if ["- [x]","* [x]"].contains(line) || line.hasPrefix("- [x] ") || line.hasPrefix("* [x] ") { checked += 1 }
                }
                open += todo
                done += checked
                rows.append(BoardRow(area:.work,name:p,detail:tr("남은 일 \(todo) · 완료 \(checked)","Open \(todo) · Done \(checked)")))
            }
        }
        if sources > 0 { add("todo",.work,tr("남은 할 일","Open tasks"),open,tr("문서 \(sources) · 완료 \(done)","\(sources) documents · \(done) done")) }
        finishSection(files,"todo")
    }

    mutating func harness(_ files: BoardFiles) {
        var skills = 0, agents = 0, rules = 0
        var hookKinds = Set<String>()
        for (name,limit) in [("AGENTS.md",24000),("CLAUDE.md",10000),("GEMINI.md",12000)] {
            guard let file = files.info(name) else { continue }
            rules += 1
            let ratio = Double(file.st_size)/Double(limit)
            let title = String(name.dropLast(3))
            rows.append(BoardRow(area:.harness,name:title,detail:tr("규칙 문서 · 권장 바이트의 ","Rules · byte budget used ") + "\(Int(100*ratio))%",
                                 tone:ratio > 1 ? .watch : .normal))
        }
        for dir in [".agents",".claude",".codex",".gemini"] {
            for name in files.names(dir+"/skills",folders:true) where files.info(dir+"/skills/"+name+"/SKILL.md") != nil {
                skills += 1
                rows.append(BoardRow(area:.harness,name:name,detail:tr("스킬","Skill") + " · " + String(dir.dropFirst())))
            }
            for name in files.names(dir+"/agents") where name.hasSuffix(".md") || name.hasSuffix(".toml") {
                agents += 1
                rows.append(BoardRow(area:.harness,name:name,detail:tr("에이전트","Agent") + " · " + String(dir.dropFirst())))
            }
            for file in ["/settings.json","/hooks.json"] {
                if let data = files.data(dir+file),
                   let json = try? JSONSerialization.jsonObject(with:data) as? [String:Any],
                   let events = json["hooks"] as? [String:Any] { hookKinds.formUnion(events.keys) }
            }
        }
        let hooks = hookKinds.count
        if skills+agents+rules+hooks > 0 {
            add("skills",.harness,tr("등록된 스킬","Skills"),skills,
                tr("에이전트 \(agents) · 규칙 \(rules) · 훅 유형 \(hooks)","\(agents) agents · \(rules) rules · \(hooks) hook types"))
        }
    }
}
