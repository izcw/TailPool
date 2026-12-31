#if os(iOS)
import Foundation

extension DownloadSettings {
    mutating func chooseFolder(_ url: URL) throws {
        guard url.startAccessingSecurityScopedResource() else { throw CocoaError(.fileReadNoPermission) }
        defer { url.stopAccessingSecurityScopedResource() }
        guard try url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true else {
            throw CocoaError(.fileReadUnknown)
        }
        let data = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil,
                                        relativeTo: nil)
        let name = url.lastPathComponent
        bookmark = data
        folder = name.isEmpty ? url.path : name
    }
}

/// The demo has real bytes for its text documents. Metadata-only items stay
/// in the transfer list until a network transport can provide their contents.
struct LocalWrite: Sendable, Identifiable {
    let id = UUID()
    let destination: DownloadSettings
    let subdirectory: String?
    let filename: String
    let text: String
}

actor DownloadWriter {
    static let shared = DownloadWriter()

    func save(_ request: LocalWrite) throws -> String {
        try Task.checkCancellation()
        let manager = FileManager.default
        let destination = request.destination
        var directory: URL
        var scoped: URL?
        defer { scoped?.stopAccessingSecurityScopedResource() }

        if let data = destination.bookmark {
            var stale = false
            let url = try URL(resolvingBookmarkData: data, options: .withoutUI, relativeTo: nil,
                              bookmarkDataIsStale: &stale)
            guard !stale, url.startAccessingSecurityScopedResource() else {
                throw CocoaError(.fileWriteNoPermission)
            }
            scoped = url
            directory = url
        } else {
            directory = try manager.url(for: .documentDirectory, in: .userDomainMask,
                                        appropriateFor: nil, create: true)
            if !destination.folder.isEmpty {
                guard DownloadSettings.validName(destination.folder) else { throw CocoaError(.fileWriteInvalidFileName) }
                directory.appendPathComponent(destination.folder, isDirectory: true)
            }
        }
        if let group = request.subdirectory {
            guard DownloadSettings.validName(group) else { throw CocoaError(.fileWriteInvalidFileName) }
            directory.appendPathComponent(group, isDirectory: true)
        }
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        let name = request.filename
        guard name != ".", name != "..", !name.isEmpty, !name.contains("/"), !name.contains("\0") else {
            throw CocoaError(.fileWriteInvalidFileName)
        }
        let data = Data(request.text.utf8)
        let source = directory.appendingPathComponent(name, isDirectory: false)
        let stem = source.deletingPathExtension().lastPathComponent
        let ext = source.pathExtension.isEmpty ? "" : "." + source.pathExtension
        // Exclusive creation also protects a file created between attempts by another app.
        for index in 1...1000 {
            try Task.checkCancellation()
            let candidate = index == 1 ? name : "\(stem) (\(index))\(ext)"
            let url = directory.appendingPathComponent(candidate, isDirectory: false)
            do {
                try data.write(to: url, options: .withoutOverwriting)
                return candidate
            } catch let error as CocoaError where error.code == .fileWriteFileExists {
                continue
            }
        }
        throw CocoaError(.fileWriteFileExists)
    }
}
#endif
