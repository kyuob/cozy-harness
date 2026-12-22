import Foundation
import Darwin

struct MonitorFile: Codable, Sendable {
    let path: String
    let device: dev_t
    let inode: ino_t

    init(_ url: URL) throws {
        guard url.isFileURL, url.pathExtension.lowercased() == "json" else { throw BoardFailure.invalid }
        path = url.resolvingSymlinksInPath().standardizedFileURL.path
        var st = stat()
        guard lstat(path,&st) == 0, st.st_mode & S_IFMT == S_IFREG else { throw BoardFailure.invalid }
        let parent = URL(fileURLWithPath:path).deletingLastPathComponent()
        guard lstat(parent.path,&st) == 0 else { throw BoardFailure.invalid }
        device = st.st_dev
        inode = st.st_ino
    }
    // Pin the containing folder. Monitors commonly replace the JSON atomically.
    func load() -> Data? {
        let url = URL(fileURLWithPath:path)
        let dir = open(url.deletingLastPathComponent().path,O_CLOEXEC | O_NOFOLLOW | O_DIRECTORY | O_RDONLY)
        guard dir >= 0 else { return nil }
        defer { close(dir) }
        var st = stat()
        guard fstat(dir,&st) == 0, device == st.st_dev, inode == st.st_ino else { return nil }
        let fd = openat(dir,url.lastPathComponent,O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK | O_RDONLY)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        guard fstat(fd,&st) == 0, st.st_mode & S_IFMT == S_IFREG, st.st_nlink == 1,
              let data = try? FileHandle(fileDescriptor:fd,closeOnDealloc:false).read(upToCount:262145),
              data.count <= 262144 else { return nil }
        return data
    }
}
struct ServiceReport: Decodable {
    struct Item: Decodable {
        var name: String?
        var status: String?
        var last_ok: Double?
    }
    let last_run: Double?
    let services: [String:Item]
}

extension BoardSnapshot {
    static func diskCard(free: Int, total: Int) -> BoardCard {
        let ratio = max(0,min(100,Int(100 * Double(free)/Double(total))))
        let gb = Double(free) / 1_000_000_000
        let tone: BoardTone = ratio < 5 || gb < 10 ? .bad : ratio < 15 || gb < 20 ? .watch : .normal
        let size = String(format:"%.1f GB",gb)
        return BoardCard(id:"disk",area:.services,label:tr("디스크 여유","Free disk"),value:"\(ratio)% · \(size)",
                         note:tr("사용 중 \(100-ratio)%","\(100-ratio)% used"),tone:tone,count:ratio)
    }

    mutating func services(_ fs: BoardFiles, external: MonitorFile?) {
        if let values = try? URL(fileURLWithPath:root.path).resourceValues(forKeys:[.volumeAvailableCapacityKey,.volumeTotalCapacityKey]),
           let free = values.volumeAvailableCapacity, let total = values.volumeTotalCapacity, total > 0 {
            cards.append(Self.diskCard(free:free,total:total))
        }
        let file = ".cozy/data/services.json"
        guard external != nil || fs.info(file) != nil else { return }
        let data = external == nil ? fs.data(file,limit:262144) : external?.load()
        guard let data, let report = try? JSONDecoder().decode(ServiceReport.self,from:data),
              report.services.count <= 128 else {
            fs.markPartial()
            rows.append(BoardRow(area:.services,name:tr("서비스 정보","Service data"),
                                 detail:tr("상태 파일 형식이나 접근 권한을 확인하세요.","Check report format and access."),tone:.watch))
            return
        }
        let last = report.last_run.map { Date(timeIntervalSince1970:$0) }
        let fresh = last.map { (-60...1800).contains(when.timeIntervalSince($0)) } ?? false
        var failed = 0, unknown = 0, good = 0
        for (key,item) in report.services.sorted(by: { $0.key < $1.key }) where key != "disk" {
            let verdict = item.status ?? "unknown"
            let status: String, tone: BoardTone
            if verdict == "ok" { good += 1; status = tr("정상","Online"); tone = .good }
            else if verdict == "fail" { failed += 1; status = tr("장애","Down"); tone = .bad }
            else { unknown += 1; status = tr("확인 불가","Unknown"); tone = .unknown }
            let name = String((item.name ?? key).prefix(64))
            rows.append(BoardRow(area:.services,name:name,detail:fresh ? status : tr("마지막 보고 · ","Last report · ") + status,
                                 tone:fresh ? tone : .unknown,date:last))
        }
        serviceTotal = good + failed + unknown
        if !fresh {
            rows.append(BoardRow(area:.services,name:tr("감시 기록","Monitor"),detail:tr("최근 상태를 확인할 수 없어요.","No recent report."),tone:.watch))
        }
        cards.append(BoardCard(id:"services",area:.services,label:tr("정상 서비스","Online services"),
                               value:fresh ? "\(good) / \(good+failed+unknown)" : "—",
                               note:fresh ? tr("장애 \(failed) · 미확인 \(unknown)","\(failed) down · \(unknown) unknown") : tr("새 상태 보고 필요","Waiting for a fresh report"),
                               tone:!fresh || failed+good+unknown == 0 ? .unknown : failed > 0 ? .bad : unknown > 0 ? .watch : .good,
                               count:fresh ? good : nil))
    }
}
