import Foundation
import Darwin

enum BoardFailure: Error { case unavailable, notAllowed, invalid, tooMany }

struct BoardRoot: Identifiable, Codable, Hashable, Sendable {
    let id: UUID
    let path: String
    let device: dev_t
    let inode: ino_t
    var name: String { URL(fileURLWithPath: path).lastPathComponent }

    init(_ folder: URL, id: UUID = UUID()) throws {
        guard folder.isFileURL else { throw BoardFailure.notAllowed }
        let url = folder.resolvingSymlinksInPath().standardizedFileURL
        let home = FileManager.default.homeDirectoryForCurrentUser.resolvingSymlinksInPath().path
        let parts = url.pathComponents.map { $0.lowercased() }
        let denied: Set<String> = [".git",".ssh",".aws",".gnupg",".config",".codex",".claude",".kube","library","keychains"]
        guard parts.count >= 3, url.path != home, !home.hasPrefix(url.path + "/"),
              !(parts[1] == "volumes" && parts.count < 4), !(parts[1] == "users" && parts.count == 3),
              !["system","usr","bin","sbin","dev","applications"].contains(parts[1]),
              !(parts[1] == "private" && (parts[2] == "etc" || (parts[2] == "var" && parts.count < 4))),
              denied.isDisjoint(with: parts)
        else { throw BoardFailure.notAllowed }
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_DIRECTORY)
        guard fd >= 0 else { throw BoardFailure.unavailable }
        defer { close(fd) }
        var st = stat()
        guard fstat(fd, &st) == 0 else { throw BoardFailure.unavailable }
        self.id = id
        path = url.path
        device = st.st_dev
        inode = st.st_ino
    }
}

// Each reader has a bounded budget and a pinned root. Never follow a project symlink.
final class BoardFiles {
    let root: BoardRoot
    private let descriptor: Int32
    private(set) var partial = false
    private var remaining: Int
    private let forGoals: Bool
    static let goalLimit = 65_536
    static let skipped: Set<String> = ["node_modules","archive","build","dist","DerivedData","Pods","vendor","target","Library","__pycache__"]

    init(_ root: BoardRoot, forGoals: Bool = false) throws {
        self.forGoals = forGoals
        remaining = (forGoals ? 64 : 12) * 1024 * 1024
        let fd = open(root.path, O_RDONLY | O_NOFOLLOW | O_DIRECTORY | O_CLOEXEC)
        var st = stat()
        guard fd >= 0, fstat(fd, &st) == 0, st.st_dev == root.device, st.st_ino == root.inode else {
            if fd >= 0 { close(fd) }
            throw BoardFailure.unavailable
        }
        self.root = root
        descriptor = fd
    }
    deinit { close(descriptor) }

    private func handle(_ relative: String, directory: Bool) -> Int32? {
        let parts = relative.isEmpty ? [] : relative.components(separatedBy: "/")
        guard parts.count <= 12, !Task.isCancelled, parts.allSatisfy({
            !$0.isEmpty && $0 != "." && $0 != ".." && !$0.utf8.contains(0)
        }) else { return nil }
        var fd = openat(descriptor, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard fd >= 0 else { partial = true; return nil }
        for (i, part) in parts.enumerated() {
            let dir = directory || i < parts.count - 1
            let next = openat(fd, part, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK | (dir ? O_DIRECTORY : 0))
            let code = errno
            close(fd)
            guard next >= 0 else {
                if code != ENOENT && code != ENOTDIR { partial = true }
                return nil
            }
            var st = stat()
            guard fstat(next,&st) == 0, st.st_dev == root.device,
                  dir ? (st.st_mode & S_IFMT == S_IFDIR) : (st.st_mode & S_IFMT == S_IFREG && st.st_nlink == 1)
            else { close(next); return nil }
            fd = next
        }
        return fd
    }

    func names(_ relative: String = "", limit: Int = 256, folders: Bool = false) -> [String] {
        guard let fd = handle(relative, directory: true) else { return [] }
        guard let d = fdopendir(fd) else { close(fd); partial = true; return [] }
        defer { closedir(d) }
        var rows = [String]()
        var seen = 0
        while !Task.isCancelled {
            errno = 0
            guard let item = readdir(d) else {
                if errno != 0 { partial = true }
                break
            }
            seen += 1
            guard seen < (forGoals ? Self.goalLimit + 4096 : 4096) else { partial = true; break }
            let name = withUnsafePointer(to: &item.pointee.d_name) {
                $0.withMemoryRebound(to: CChar.self, capacity: 1024) { String(validatingUTF8: $0) }
            }
            guard let name, !name.hasPrefix("."), forGoals || !Self.skipped.contains(name),
                  name.rangeOfCharacter(from: .controlCharacters) == nil else { continue }
            var st = stat()
            guard fstatat(fd,name,&st,AT_SYMLINK_NOFOLLOW) == 0 else { partial = true; continue }
            guard st.st_dev == root.device,
                  (st.st_mode & S_IFMT) == (folders ? S_IFDIR : S_IFREG) else { continue }
            if rows.count == limit { partial = true; break }
            rows.append(name)
        }
        return rows.sorted()
    }
    func exists(_ relative: String, _ name: String) -> Bool {
        guard let fd = handle(relative,directory:true) else { return true }
        defer { close(fd) }
        var st = stat()
        return fstatat(fd,name,&st,AT_SYMLINK_NOFOLLOW) == 0 || errno != ENOENT
    }
    func info(_ path: String, folder: Bool = false) -> stat? {
        guard let fd = handle(path,directory: folder) else { return nil }
        defer { close(fd) }
        var st = stat()
        return fstat(fd,&st) == 0 ? st : nil
    }
    func data(_ path: String, limit: Int = 131072) -> Data? {
        guard !path.isEmpty, let fd = handle(path,directory: false) else { return nil }
        defer { close(fd) }
        var st = stat()
        let cap = min(limit, remaining)
        guard fstat(fd,&st) == 0, st.st_size <= cap, cap > 0 else { partial = true; return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: false)
        guard let bytes = try? file.read(upToCount: cap + 1), bytes.count <= cap else {
            if st.st_size == 0 { return Data() }
            partial = true
            return nil
        }
        remaining -= bytes.count
        return bytes
    }
    func text(_ path: String) -> String? {
        data(path).flatMap { String(data: $0,encoding: .utf8) }
    }
    func children(_ relative: String = "") -> [String] {
        names(relative,limit: 80,folders: true).map { relative.isEmpty ? $0 : relative + "/" + $0 }
    }
    func markPartial() { partial = true }
    func takePartial() -> Bool {
        defer { partial = false }
        return partial
    }
}
