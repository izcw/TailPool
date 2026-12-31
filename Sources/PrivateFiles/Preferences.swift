import SwiftUI
#if os(iOS)
import Foundation
#endif

enum Appearance: String, CaseIterable {
    case system, light, dark

    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }

    var title: String {
        switch self {
        case .system: return "跟随系统"
        case .light: return "浅色"
        case .dark: return "深色"
        }
    }
}

enum AppLanguage: String, CaseIterable, Sendable {
    case system, simplified = "zh-Hans", traditional = "zh-Hant", english = "en"

    var title: String {
        switch self {
        case .system: return "跟随系统"
        case .simplified: return "简体中文"
        case .traditional: return "繁體中文"
        case .english: return "English"
        }
    }

    var resolved: AppLanguage {
        guard self == .system else { return self }
        #if os(iOS)
        for identifier in Locale.preferredLanguages {
            let tag = identifier.lowercased()
            if tag.hasPrefix("en") { return .english }
            if tag.hasPrefix("zh") {
                return tag.contains("hant") || tag.hasSuffix("-tw") ||
                    tag.hasSuffix("-hk") || tag.hasSuffix("-mo") ? .traditional : .simplified
            }
        }
        return .english
        #else
        return .simplified
        #endif
    }
}

/// A location is captured when a transfer is requested. Later preferences
/// never move an earlier transfer or change its intended directory.
struct DownloadSettings: Codable, Equatable, Sendable {
    var folder = "Downloads"
    var groupByServer = false

    #if os(iOS)
    var bookmark: Data?
    #endif

    var usesFiles: Bool {
        #if os(iOS)
        bookmark != nil
        #else
        false
        #endif
    }

    var path: String {
        if usesFiles { return folder }
        return folder.isEmpty ? "TailPool" : "TailPool / " + folder
    }

    static func validName(_ value: String) -> Bool {
        !value.isEmpty && !value.hasPrefix(".") && value.utf8.count <= 180 &&
            !value.contains(where: { "/\\:".contains($0) || $0.isNewline }) &&
            !value.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 })
    }

    mutating func useLocalFolder(_ name: String) {
        guard name.isEmpty || Self.validName(name) else { return }
        #if os(iOS)
        bookmark = nil
        #endif
        folder = name
    }

    func serverDirectory(_ server: Server, among servers: [Server]) -> String? {
        guard groupByServer else { return nil }
        let duplicate = servers.contains {
            $0.id != server.id && $0.name.lowercased() == server.name.lowercased()
        }
        if !duplicate && Self.validName(server.name) { return server.name }
        // Server display names may contain characters forbidden in file names.
        let address = String(server.address.map { "/\\:".contains($0) ? "-" : $0 })
        if duplicate {
            let qualified = server.name + " (" + address + ")"
            if Self.validName(qualified) { return qualified }
        }
        return Self.validName(address) ? address : "Server"
    }

    static func load() -> Self {
        #if os(iOS)
        if let data = UserDefaults.standard.data(forKey: "downloadSettings"),
           let saved = try? JSONDecoder().decode(Self.self, from: data) {
            return saved
        }
        #endif
        return Self()
    }

    func persist() {
        #if os(iOS)
        if let data = try? JSONEncoder().encode(self) {
            UserDefaults.standard.set(data, forKey: "downloadSettings")
        }
        #endif
    }
}

struct Transfer {
    var route: BrowserRoute
    let directory: String
    #if os(iOS)
    var write: LocalWrite?
    #endif
    var savedName: String?
    var status: String { savedName == nil ? "已加入传输" : "已保存" }
}
