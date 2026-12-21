import AppKit
import SQLite3

// The parent supplies pending stories through a pipe. Never send URLs, visit
// dates, folder paths or the contents of SQLite errors back through that pipe.
struct Request: Decodable {
    let bookmark: Data?
    let candidates: [String: [Int]]
}
struct Response: Encodable {
    var ids: [Int] = []
    var bookmark: Data?
    var error: String?
}
enum Failure: String, Error {
    case cancelled, permission, missing, busy, database
}

func choose() throws -> URL {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    app.activate()
    let panel = NSOpenPanel()
    panel.title = "News Agent · Firefox history"
    panel.message = "Choose the Firefox profile folder containing places.sqlite. News Agent checks visits to pending stories every 15 minutes."
    panel.prompt = "Use Profile"
    panel.canChooseDirectories = true
    panel.canChooseFiles = false
    panel.canCreateDirectories = false
    panel.showsHiddenFiles = true
    panel.directoryURL = URL(fileURLWithPath: NSHomeDirectoryForUser(NSUserName())!)
        .appendingPathComponent("Library/Application Support/Firefox/Profiles")
    guard panel.runModal() == .OK, let url = panel.url else { throw Failure.cancelled }
    return url
}

func key(_ url: String) -> String {
    guard url.contains("?") || url.contains("#"),
          var parts = URLComponents(string: url) else { return url }
    parts.fragment = nil
    if let query = parts.percentEncodedQuery {
        let cleaned = query.split(separator: "&").filter { item in
            let name = item.prefix(while: { $0 != "=" }).lowercased()
            return !name.hasPrefix("utm_") && !name.hasPrefix("fbclid") && !name.hasPrefix("gclid")
        }.joined(separator: "&")
        parts.percentEncodedQuery = cleaned.isEmpty ? nil : cleaned
    }
    return parts.string ?? url
}

func query(_ folder: URL, _ candidates: [String: [Int]]) throws -> [Int] {
    let file = folder.appendingPathComponent("places.sqlite")
    guard FileManager.default.fileExists(atPath: file.path) else { throw Failure.missing }
    var db: OpaquePointer?
    defer { sqlite3_close(db) }
    guard sqlite3_open_v2(file.path, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK else {
        throw Failure.permission
    }
    sqlite3_busy_timeout(db, 1000)
    var statement: OpaquePointer?
    defer { sqlite3_finalize(statement) }
    let sql = "SELECT url FROM moz_places WHERE last_visit_date IS NOT NULL AND hidden=0"
    var rc = sqlite3_prepare_v2(db, sql, -1, &statement, nil)
    var ids = Set<Int>()
    if rc == SQLITE_OK {
        rc = sqlite3_step(statement)
        while rc == SQLITE_ROW {
            if let raw = sqlite3_column_text(statement, 0) {
                let url = String(cString: raw)
                if let hits = candidates[url] ?? candidates[key(url)] { ids.formUnion(hits) }
            }
            rc = sqlite3_step(statement)
        }
    }
    if rc == SQLITE_BUSY || rc == SQLITE_LOCKED { throw Failure.busy }
    guard rc == SQLITE_DONE else { throw Failure.database }
    return ids.sorted()
}

// Firefox may hold an exclusive SQLite lock for its whole session. In that case
// let SQLite reconstruct the WAL index in a private, short-lived directory.
// Never use immutable=1 against a live database (it could miss recent visits).
func matches(_ folder: URL, _ candidates: [String: [Int]]) throws -> [Int] {
    do { return try query(folder, candidates) }
    catch Failure.busy {}
    let fm = FileManager.default
    let db = folder.appendingPathComponent("places.sqlite")
    let wal = folder.appendingPathComponent("places.sqlite-wal")
    let journal = folder.appendingPathComponent("places.sqlite-journal")
    func version(_ url: URL) throws -> String {
        if !fm.fileExists(atPath: url.path) { return "" }
        let attrs = try fm.attributesOfItem(atPath: url.path)
        guard attrs[.type] as? FileAttributeType == .typeRegular,
              let date = attrs[.modificationDate] as? Date,
              let size = attrs[.size] as? NSNumber,
              let inode = attrs[.systemFileNumber] as? NSNumber else { throw Failure.database }
        return "\(inode)-\(size)-\(date.timeIntervalSince1970)"
    }
    for _ in 0..<3 {
        let temp = fm.temporaryDirectory.appendingPathComponent("daybook-" + UUID().uuidString)
        try fm.createDirectory(at: temp, withIntermediateDirectories: false,
                               attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: temp) }
        let before = try [db,wal,journal].map(version)
        if before[0].isEmpty || !before[2].isEmpty { throw Failure.busy }
        try fm.copyItem(at: db, to: temp.appendingPathComponent(db.lastPathComponent))
        if !before[1].isEmpty {
            do { try fm.copyItem(at: wal, to: temp.appendingPathComponent(wal.lastPathComponent)) }
            catch { continue }
        }
        guard try [db,wal,journal].map(version) == before else { continue }
        return try query(temp, candidates)
    }
    throw Failure.busy
}

func run() throws -> Response {
    let request = try JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile())
    #if FIXTURE
    return Response(ids: try matches(URL(fileURLWithPath: CommandLine.arguments[1]), request.candidates))
    #else
    let folder: URL
    var stale = false
    if let saved = request.bookmark {
        folder = try URL(resolvingBookmarkData: saved, options: [.withSecurityScope, .withoutUI],
                         relativeTo: nil, bookmarkDataIsStale: &stale)
        guard folder.startAccessingSecurityScopedResource() else { throw Failure.permission }
    } else {
        guard CommandLine.arguments.dropFirst().first == "choose" else { throw Failure.permission }
        folder = try choose()
    }
    defer { folder.stopAccessingSecurityScopedResource() }
    let ids = try matches(folder, request.candidates)
    let bookmark = request.bookmark == nil || stale
        ? try folder.bookmarkData(options: [.withSecurityScope, .securityScopeAllowOnlyReadAccess],
                                  includingResourceValuesForKeys: nil, relativeTo: nil)
        : nil
    return Response(ids: ids, bookmark: bookmark)
    #endif
}

let response: Response
do { response = try run() }
catch let e as Failure { response = Response(error: e.rawValue) }
catch { response = Response(error: Failure.permission.rawValue) }
FileHandle.standardOutput.write(try JSONEncoder().encode(response))
