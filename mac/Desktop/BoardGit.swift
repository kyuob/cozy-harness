import Foundation

struct BoardGit {
    var branch = "HEAD"
    var ahead: Int?
    var behind: Int?
    var dirty = false
    var broken = 0

    static func parse(_ text: String) -> Self? {
        var result = Self()
        var header = false
        for line in text.split(separator:"\n") {
            if line.hasPrefix("# branch.head ") {
                header = true
                result.branch = String(line.dropFirst(14))
            } else if line.hasPrefix("# branch.ab ") {
                let counts = line.split(separator:" ")
                if counts.count == 4 {
                    result.ahead = Int(counts[2])
                    result.behind = Int(counts[3].dropFirst())
                }
            } else if !line.hasPrefix("#") { result.dirty = true }
        }
        return header ? result : nil
    }

    // Git can run extensions from repository config. Decline custom filters and includes.
    static func status(_ fs: BoardFiles, prefix: String) -> Self? {
        let meta = prefix + ".git/"
        guard !fs.exists(prefix+".git","commondir"), !fs.exists(prefix+".git","config.worktree"),
              let config = fs.text(meta+"config"), !Task.isCancelled,
              !config.contains("\u{FEFF}"), config.range(of: #"(?im)^\s*\[\s*(filter|include|includeif|extensions)\b|(?:^|\])\s*(worktree|fsmonitor|hookspath|attributesfile|excludesfile|command)\s*="#, options:.regularExpression) == nil,
              fs.info(meta+"objects",folder:true) != nil, fs.info(meta+"objects/info",folder:true) != nil,
              !fs.exists(meta+"objects/info","alternates"), !fs.exists(meta+"objects/info","http-alternates"),
              fs.info(meta+"HEAD") != nil, fs.info(meta+"refs",folder:true) != nil else { return nil }
        let path = URL(fileURLWithPath:fs.root.path).appendingPathComponent(prefix)
        guard path.resolvingSymlinksInPath().standardizedFileURL.path == path.standardizedFileURL.path,
              (try? BoardFiles(fs.root)) != nil else { return nil }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath:"/usr/bin/git")
        proc.environment = ["PATH":"/usr/bin:/bin","HOME":"/var/empty","LC_ALL":"C",
                            "GIT_CONFIG_NOSYSTEM":"1","GIT_CONFIG_GLOBAL":"/dev/null","GIT_TERMINAL_PROMPT":"0",
                            "GIT_NO_LAZY_FETCH":"1","GIT_ALLOW_PROTOCOL":"","GIT_ATTR_NOSYSTEM":"1"]
        proc.arguments = ["--no-optional-locks","--no-pager","-c","core.fsmonitor=false","-c","core.hooksPath=/dev/null",
                          "-c","core.untrackedCache=false","-C",path.path,"--git-dir=.git","--work-tree=.",
                          "status","--porcelain=v2","--branch","--ignore-submodules=all","--untracked-files=normal"]
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = FileHandle.nullDevice
        proc.standardInput = FileHandle.nullDevice
        do { try proc.run() } catch { return nil }
        DispatchQueue.global().asyncAfter(deadline:.now()+3) {
            if proc.isRunning { proc.terminate() }
        }
        var output = Data()
        while let chunk = try? pipe.fileHandleForReading.read(upToCount:65536), !chunk.isEmpty {
            if output.count + chunk.count > 1024 * 1024 || Task.isCancelled {
                if proc.isRunning { proc.terminate() }
                try? pipe.fileHandleForReading.close()
                proc.waitUntilExit()
                return nil
            }
            output.append(chunk)
        }
        proc.waitUntilExit()
        guard proc.terminationStatus == 0, var value = parse(String(decoding:output,as:UTF8.self)) else { return nil }
        for ref in fs.names(meta+"worktrees",folders:true) {
            guard let raw = fs.text(meta+"worktrees/"+ref+"/gitdir") else { continue }
            let rawPath = raw.trimmingCharacters(in:.whitespacesAndNewlines)
            let pointer = rawPath.hasPrefix("/tmp/") || rawPath.hasPrefix("/var/") ? "/private" + rawPath : rawPath
            guard pointer.hasPrefix(fs.root.path+"/"), pointer.hasSuffix("/.git") else { continue }
            let relative = String(pointer.dropFirst(fs.root.path.count+1))
            if !relative.contains("../"), fs.info(relative) == nil { value.broken += 1 }
        }
        return value
    }
}

extension BoardSnapshot {
    mutating func repositories(_ fs: BoardFiles) {
        var available = 0
        var todo = [""], checked = 0, total = 0, changes = 0, ahead = 0, known = 0, broken = 0
        let end = ProcessInfo.processInfo.systemUptime + 12
        while !todo.isEmpty && !Task.isCancelled {
            if checked >= 320 || total >= 40 || ProcessInfo.processInfo.systemUptime > end {
                fs.markPartial()
                break
            }
            let dir = todo.removeFirst()
            let prefix = dir.isEmpty ? "" : dir + "/"
            checked += 1
            let folder = fs.info(prefix+".git",folder:true) != nil
            let linked = !folder && fs.info(prefix+".git") != nil
            if !folder && !linked && dir.split(separator:"/").count < 3 {
                todo.append(contentsOf:fs.children(dir))
            }
            guard folder || linked else { continue }
            let name = dir.isEmpty ? root.name : dir
            if linked {
                rows.append(BoardRow(area:.repositories,name:name,detail:tr("별도 작업 트리 · 집계 제외","Linked worktree · excluded")))
                continue
            }
            total += 1
            guard let git = BoardGit.status(fs,prefix:prefix) else {
                fs.markPartial()
                rows.append(BoardRow(area:.repositories,name:name,detail:tr("별도 작업 트리 또는 상태 확인 불가","Linked worktree or status unavailable"),tone:.unknown))
                continue
            }
            available += 1
            changes += git.dirty ? 1 : 0
            ahead += git.ahead ?? 0
            known += git.ahead == nil ? 0 : 1
            broken += git.broken
            var parts = [git.branch, git.dirty ? tr("커밋 전 변경","Changes") : tr("변경 없음","Clean")]
            if let a = git.ahead, let b = git.behind { parts.append("↑ \(a)   ↓ \(b)") }
            else { parts.append(tr("추적 정보 없음","No tracking data")) }
            if git.broken > 0 { parts.append(tr("끊긴 작업 트리","Missing worktrees") + " \(git.broken)") }
            rows.append(BoardRow(area:.repositories,name:name,detail:parts.joined(separator:"  ·  "),
                                 tone:git.broken > 0 ? .bad : (git.dirty || (git.ahead ?? 0)>0 ? .watch : .good)))
        }
        guard available > 0 else { return }
        add("changes",.repositories,tr("변경된 저장소","Modified repos"),changes,tr("확인한 저장소","Checked") + " \(available)/\(total)",changes == 0 ? .normal : .watch)
        if known > 0 {
            add("ahead",.repositories,tr("미푸시 커밋","Ahead of upstream"),ahead,tr("로컬 추적 정보","Local tracking") + " \(known)/\(total)",ahead > 0 ? .watch : .normal)
        }
        if broken > 0 { add("missing",.repositories,tr("끊긴 작업 트리","Missing worktrees"),broken,tr("작업공간 내부","Inside this folder"),.bad) }
    }
}
