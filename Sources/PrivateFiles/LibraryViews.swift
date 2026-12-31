import SwiftUI

struct SavedItems: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    @Binding var library: FileLibrary
    let isTransfers: Bool
    let isVisible: Bool
    let open: (BrowserRoute) -> Void
    private enum Collection { case favorites, flagged, recent }
    @State private var collection = Collection.favorites
    private var recent: Bool { collection == .recent }
    private var flags: Bool { collection == .flagged }
    @State private var query = ""
    @State private var confirmingClear = false
    @State private var presentation: FilePresentation?

    private var allItems: [BrowserRoute] {
        if recent { return library.recentFolders }
        if flags { return library.flagged }
        return isTransfers ? library.downloads : library.favorites
    }

    private var matches: [BrowserRoute] {
        guard !query.isEmpty else { return allItems }
        let term = query.lowercased()
        return allItems.filter { route in
            if isTransfers, let transfer = library.transfer(for: route.target),
               transfer.directory.lowercased().contains(term) ||
                transfer.savedName?.lowercased().contains(term) == true { return true }
            return route.server.address.lowercased().contains(term) ||
            route.path.contains { $0.name.lowercased().contains(term) }
        }
    }

    private var title: String {
        if flags { return "旗标" }
        return recent ? "最近访问" : isTransfers ? "传输" : "收藏"
    }
    private var removalLabel: String { recent || isTransfers ? "移除记录" : "取消收藏" }

    var body: some View {
        if isVisible { page } else { Color.clear }
    }

    private var page: some View {
        Group {
            if matches.isEmpty {
                EmptyFiles(symbol: query.isEmpty ? emptyIcon : "magnifyingglass",
                           description: query.isEmpty ? strings.empty(title) : strings("没有匹配的项目"))
            } else {
                FileList(items: matches) { route in row(route) }
            }
        }
        .background(surfaces.page.ignoresSafeArea())
        .navigationTitle(strings(title))
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text(strings("搜索")))
        .toolbar {
            if !isTransfers {
                if collection == .favorites && !library.flagged.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(strings("旗标"), systemImage: "flag") { switchTo(.flagged) }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(strings(collection == .favorites ? "最近访问" : "收藏"),
                           systemImage: collection == .favorites ? "clock" : "star") {
                        switchTo(collection == .favorites ? .recent : .favorites)
                    }
                }
            }
            if !allItems.isEmpty && query.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(strings("清空"), systemImage: "trash") { confirmingClear = true }
                }
            }
        }
        .sheet(item: $presentation) { action in
            FileSheet(action: action, library: $library) { presentation = nil }
        }
        .confirmationDialog(strings.confirmation("清空", strings(title)), isPresented: $confirmingClear, titleVisibility: .visible) {
            Button(strings("清空"), role: .destructive) {
                if flags { library.clearFlags() }
                else if recent { library.clearRecents() }
                else if isTransfers { library.clearDownloads() }
                else { library.clearFavorites() }
            }
            Button(strings("取消"), role: .cancel) {}
        } message: {
            Text(strings("仅移除本机记录，原文件会保留。"))
        }
    }

    private func switchTo(_ destination: Collection) {
        query = ""
        collection = destination
    }

    private var emptyIcon: String {
        if flags { return "flag" }
        return recent ? "clock" : isTransfers ? "arrow.up.arrow.down" : "star"
    }

    private func row(_ route: BrowserRoute) -> some View {
        let remove: () -> Void = {
            if recent { library.forgetRecent(route) }
            else if isTransfers { library.removeDownload(route.target) }
            else if library.isFavorite(route.target) { library.toggleFavorite(route) }
        }
        let flag = QuickAction.flag(isSet: library.isFlagged(route.target)) { library.toggleFlag(route) }
        return ActionRow(removalLabel: removalLabel, quick: flag,
                         remove: flags ? nil : remove, open: { open(route) }) {
            FileRow(route: route, library: library, showLocation: true,
                    transfer: isTransfers ? library.transfer(for: route.target) : nil)
        } commands: { close in
            FileActions(route: route, library: $library, presentation: $presentation,
                        open: { open(route) }, remove: recent || isTransfers ? remove : nil,
                        removalLabel: removalLabel, close: close)
        }
    }
}

struct FileDetail: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    let route: BrowserRoute
    @Binding var library: FileLibrary
    @State private var presentation: FilePresentation?

    private var entry: Entry { route.target }

    private var fileType: String {
        switch entry.kind {
        case "pdf": return "PDF 文稿"
        case "text": return "纯文本文稿"
        case "image": return "图像"
        case "video": return "视频"
        case "audio": return "音频"
        case "zip": return "ZIP 压缩文件"
        case "exe": return "Windows 应用程序"
        default: return entry.name.lowercased().hasSuffix(".iso") ? "磁盘映像" : "文件"
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 21) {
                IOSFileIcon(entry: entry, size: .detail)
                VStack(spacing: 7) {
                    HStack(spacing: 8) {
                        Text(entry.name).font(.title2.bold())
                        if library.isFlagged(entry) {
                            Image(systemName: "flag.fill").foregroundStyle(.orange)
                                .accessibilityLabel(strings("已加旗标"))
                        }
                        if route.isReadOnly {
                            Image(systemName: "eye").foregroundStyle(.secondary)
                                .accessibilityLabel(strings("只读"))
                        }
                    }
                    Text(strings(fileType) + "  ·  " + entry.detail)
                        .font(.subheadline).foregroundStyle(surfaces.metadata)
                    Text(entry.modified)
                        .font(.subheadline).monospacedDigit().foregroundStyle(surfaces.metadata)
                }
                .multilineTextAlignment(.center)
                HStack(spacing: 5) {
                    FileActions(route: route, library: $library, presentation: $presentation, close: {})
                }
                .padding(.horizontal, 11)
                .padding(.vertical, 5)
                .glassEffect(.regular, in: Capsule())

                if let text = library.text(for: route) {
                    Text(text)
                        .lineSpacing(5)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .multilineTextAlignment(.leading)
                        .padding(19)
                        .background(surfaces.card, in: RoundedRectangle(cornerRadius: 21))
                        #if os(iOS)
                        .textSelection(.enabled)
                        #endif
                }
                VStack(spacing: 9) {
                    Label(route.location(in: library), systemImage: "server.rack")
                    if let transfer = library.transfer(for: entry) {
                        Label(transfer.directory + (transfer.savedName.map { " / " + $0 } ?? ""),
                              systemImage: transfer.savedName == nil ? "folder" : "checkmark.circle")
                    }
                }
                .multilineTextAlignment(.center)
                .font(.subheadline).foregroundStyle(surfaces.metadata)
            }
            .frame(maxWidth: .infinity)
            .padding(22)
        }
        .background(surfaces.page.ignoresSafeArea())
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $presentation) { action in
            FileSheet(action: action, library: $library) { presentation = nil }
        }
    }
}
