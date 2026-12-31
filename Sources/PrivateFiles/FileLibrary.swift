import SwiftUI
#if os(iOS)
import Foundation
#endif

struct BrowserRoute: Hashable, Identifiable {
    let server: Server
    let path: [Entry]

    var target: Entry { path.last ?? server.root }
    var id: String { target.id }

    // Navigation uses the immutable location. Editing a descendant does not move this entry.
    static func == (lhs: BrowserRoute, rhs: BrowserRoute) -> Bool {
        lhs.server.id == rhs.server.id && lhs.path.elementsEqual(rhs.path, by: { $0.id == $1.id })
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(server.id)
        for component in path { hasher.combine(component.id) }
    }

    var isReadOnly: Bool { path.contains { $0.permission == "只读" } }
    var canModify: Bool {
        server.online && path.count > 2 && path[1].permission == "可读写" && !isReadOnly
    }

    var smbPath: String {
        var address = server.address
        if address.hasPrefix("[") && address.hasSuffix("]") {
            address = String(address.dropFirst().dropLast())
        }
        let ipv6 = address.filter { $0 == ":" }.count > 1
        let host = Self.escaped(address, allowColon: ipv6)
        let base = "smb://" + (ipv6 ? "[\(host)]" : host)
        return base + path.dropFirst().map { "/" + Self.escaped($0.name) }.joined()
    }

    // Encode individual UTF-8 components so names cannot add URL delimiters.
    private static func escaped(_ value: String, allowColon: Bool = false) -> String {
        let hex = Array("0123456789ABCDEF".utf8)
        var output = [UInt8]()
        for byte in value.utf8 {
            switch byte {
            case 48...57, 65...90, 97...122, 45, 46, 95, 126:
                output.append(byte)
            case 58 where allowColon:
                output.append(byte)
            default:
                output.append(37)
                output.append(hex[Int(byte >> 4)])
                output.append(hex[Int(byte & 15)])
            }
        }
        return String(decoding: output, as: UTF8.self)
    }

    /// Rebuild each level so back navigation also works after opening a recent folder.
    func levels(through index: Int) -> [BrowserRoute] {
        guard path.indices.contains(index) else { return [] }
        return (0...index).map { BrowserRoute(server: server, path: Array(path.prefix($0 + 1))) }
    }

    static func root(_ server: Server) -> BrowserRoute {
        BrowserRoute(server: server, path: [server.root])
    }
}

struct FileLibrary {
    private(set) var servers: [Server]
    private(set) var favorites: [BrowserRoute] = []
    private(set) var flagged: [BrowserRoute] = []
    private(set) var transfers: [Transfer] = []
    var downloads: [BrowserRoute] { transfers.map(\.route) }
    var downloadSettings = DownloadSettings.load() {
        didSet { downloadSettings.persist() }
    }
    private(set) var refreshCount = 0
    private(set) var recentFolders: [BrowserRoute] = []

    // Build each sample tree once. File operations reuse its stable root.
    private var roots: [String: Entry] = [:]

    init() {
        servers = SavedServers.load()
        for server in servers { roots[server.id] = server.root }
    }
    #if !os(iOS)
    private var previewMinute = 9 * 60
    #endif

    var didRefresh: Bool { refreshCount > 0 }

    /// Resolve every component by stable ID, including when an ancestor was renamed.
    func resolve(_ route: BrowserRoute) -> BrowserRoute? {
        guard let server = servers.first(where: { $0.id == route.server.id }),
              route.path.first?.id == server.id else { return nil }
        guard var current = roots[server.id] else { return nil }
        var path = [current]
        for component in route.path.dropFirst() {
            guard let next = current.children.first(where: { $0.id == component.id }) else { return nil }
            path.append(next)
            current = next
        }
        return BrowserRoute(server: server, path: path)
    }

    func text(for route: BrowserRoute) -> String? {
        guard let current = resolve(route), current.target.kind == "text" else { return nil }
        return current.target.text
    }

    mutating func update(_ route: BrowserRoute, name: String, contents: String?) -> String? {
        guard let current = resolve(route) else { return "此项目已移除。" }
        guard current.canModify else {
            return current.isReadOnly ? "此共享文件夹为只读。" : "无法修改此项目。"
        }
        let proposed = Self.trim(name)
        if proposed.isEmpty { return "请输入名称。" }
        if proposed.hasSuffix(".") { return "名称不能以句点结尾。" }
        if proposed.utf16.count > 255 { return "名称过长，请缩短至 255 个字符以内。" }
        if proposed.contains(where: { "<>:\"/\\|?*".contains($0) }) ||
            proposed.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) {
            return "名称不能包含斜杠、冒号、引号、问号等特殊字符。"
        }
        let parent = current.path[current.path.count - 2]
        if parent.children.contains(where: { $0.id != current.id && $0.name.lowercased() == proposed.lowercased() }) {
            return "此文件夹中已有同名项目，请换一个名称。"
        }
        var entry = current.target
        if let contents {
            guard entry.kind == "text" else { return "只能编辑纯文本文件。" }
            if entry.text != contents {
                entry.text = contents
                let bytes = contents.utf8.count
                entry.detail = bytes < 1_000 ? "\(bytes) B" : "\((bytes + 999) / 1_000) KB"
            }
        }
        guard entry.name != proposed || entry.text != current.target.text else { return nil }
        entry.name = proposed
        replace(current, with: entry)
        return nil
    }

    mutating func delete(_ route: BrowserRoute) {
        guard let current = resolve(route), current.canModify else { return }
        replace(current, with: nil)
    }

    /// Rebuild just the edited branch, then refresh stored paths and discard missing descendants.
    private mutating func replace(_ current: BrowserRoute, with replacement: Entry?) {
        let timestamp = modificationTime()
        var branch = replacement
        branch?.modified = timestamp
        var childID = current.id
        for var parent in current.path.dropLast().reversed() {
            guard let index = parent.children.firstIndex(where: { $0.id == childID }) else { return }
            if let child = branch {
                parent.children[index] = child
            } else {
                parent.children.remove(at: index)
                parent.detail = "\(parent.children.count) 个项目"
            }
            parent.modified = timestamp
            childID = parent.id
            branch = parent
        }
        roots[current.server.id] = branch
        refreshRoutes()
    }

    private mutating func refreshRoutes() {
        favorites = favorites.compactMap(resolve)
        flagged = flagged.compactMap(resolve)
        let currentTransfers = transfers.compactMap { original -> Transfer? in
            guard let route = resolve(original.route) else { return nil }
            var record = original
            record.route = route
            return record
        }
        transfers = currentTransfers
        recentFolders = recentFolders.compactMap(resolve)
    }

    private mutating func modificationTime() -> String {
        #if os(iOS)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy/MM/dd HH:mm"
        return formatter.string(from: Date())
        #else
        // WebAssembly preview uses a deterministic clock without Foundation.
        previewMinute += 1
        let hour = (previewMinute / 60) % 24
        let minute = previewMinute % 60
        return "2026/12/29 " + String("0\(hour)".suffix(2)) + ":" + String("0\(minute)".suffix(2))
        #endif
    }

    private static func trim(_ value: String) -> String {
        let tail = value.drop(while: { $0.isWhitespace }).reversed()
        return String(tail.drop(while: { $0.isWhitespace }).reversed())
    }

    mutating func renameServer(_ server: Server, to name: String) {
        let nickname = Self.trim(name)
        guard !nickname.isEmpty, !nickname.contains(where: { $0.isNewline }),
              let index = servers.firstIndex(where: { $0.id == server.id }) else { return }
        servers[index].name = nickname
        roots[server.id]?.name = nickname
        refreshRoutes()
        SavedServers.write(servers)
    }

    mutating func recordFolder(_ route: BrowserRoute) {
        guard let route = resolve(route), route.path.count > 1, route.target.kind == "folder",
              recentFolders.first?.id != route.id else { return }
        recentFolders.removeAll { $0.id == route.id }
        recentFolders.insert(route, at: 0)
        recentFolders = Array(recentFolders.prefix(3))
    }

    mutating func forgetRecent(_ route: BrowserRoute) {
        recentFolders.removeAll { $0.id == route.id }
    }

    mutating func clearRecents() {
        recentFolders.removeAll()
    }

    var discovered: [Server] {
        let nearby = didRefresh ? [samples[4], samples[3]] : [samples[3]]
        return nearby.filter { !contains(address: $0.address) }
    }

    func contains(address: String) -> Bool {
        servers.contains { $0.address.lowercased() == address.lowercased() }
    }

    mutating func refresh() {
        refreshCount += 1
    }

    mutating func add(_ server: Server) {
        guard !contains(address: server.address), !servers.contains(where: { $0.id == server.id }) else { return }
        servers.append(server)
        roots[server.id] = server.root
        SavedServers.write(servers)
    }

    mutating func prioritize(_ server: Server) {
        guard let index = servers.firstIndex(where: { $0.id == server.id }) else { return }
        let current = servers.remove(at: index)
        servers.insert(current, at: 0)
        SavedServers.write(servers)
    }

    mutating func forget(_ server: Server) {
        servers.removeAll { $0.id == server.id }
        roots.removeValue(forKey: server.id)
        refreshRoutes()
        SavedServers.write(servers)
    }

    func isFavorite(_ entry: Entry) -> Bool {
        favorites.contains { $0.target.id == entry.id }
    }

    mutating func toggleFavorite(_ route: BrowserRoute) {
        guard let route = resolve(route) else { return }
        if isFavorite(route.target) {
            favorites.removeAll { $0.id == route.id }
        } else {
            favorites.append(route)
        }
    }

    mutating func saveFavorites(_ routes: [BrowserRoute]) {
        for route in routes {
            guard let current = resolve(route), !isFavorite(current.target) else { continue }
            favorites.append(current)
        }
    }

    mutating func clearFavorites() {
        favorites.removeAll()
    }

    // Flags belong to this library, including when the SMB share is read-only.
    func isFlagged(_ entry: Entry) -> Bool {
        flagged.contains { $0.id == entry.id }
    }

    mutating func toggleFlag(_ route: BrowserRoute) {
        guard let current = resolve(route) else { return }
        if let index = flagged.firstIndex(where: { $0.id == current.id }) {
            flagged.remove(at: index)
        } else {
            flagged.insert(current, at: 0)
        }
    }

    mutating func clearFlags() {
        flagged.removeAll()
    }

    func transfer(for entry: Entry) -> Transfer? {
        transfers.first { $0.route.id == entry.id }
    }

    func hasDownload(_ entry: Entry) -> Bool {
        transfer(for: entry) != nil
    }

    mutating func download(_ route: BrowserRoute) {
        guard let route = resolve(route), route.target.kind != "folder", !hasDownload(route.target) else { return }
        let directory = downloadSettings.serverDirectory(route.server, among: servers)
        let path = downloadSettings.path + (directory.map { " / " + $0 } ?? "")
        var transfer = Transfer(route: route, directory: path)
        #if os(iOS)
        if let text = text(for: route) {
            transfer.write = LocalWrite(destination: downloadSettings, subdirectory: directory,
                                        filename: route.target.name, text: text)
        }
        #endif
        transfers.insert(transfer, at: 0)
    }

    #if os(iOS)
    var nextWrite: LocalWrite? { transfers.reversed().lazy.compactMap(\.write).first }

    mutating func finishWrite(_ request: LocalWrite, savedName: String?) {
        guard let index = transfers.firstIndex(where: { $0.write?.id == request.id }) else { return }
        if let savedName {
            transfers[index].savedName = savedName
            transfers[index].write = nil
        } else {
            transfers.remove(at: index)
        }
    }
    #endif

    mutating func removeDownload(_ entry: Entry) {
        transfers.removeAll { $0.route.id == entry.id }
    }

    mutating func clearDownloads() {
        transfers.removeAll()
    }
}
