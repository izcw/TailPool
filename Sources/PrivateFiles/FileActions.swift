import SwiftUI

enum FilePresentation: Identifiable {
    case edit(BrowserRoute)
    case share(BrowserRoute)

    var id: String {
        switch self {
        case .edit(let route): return "edit:" + route.id
        case .share(let route): return "share:" + route.id
        }
    }
}

/// Used by the long-press popover and by the file preview.
struct FileActions: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    let route: BrowserRoute
    @Binding var library: FileLibrary
    @Binding var presentation: FilePresentation?
    var open: (() -> Void)?
    var remove: (() -> Void)?
    var removalLabel = "删除"
    let close: () -> Void

    private var item: Entry { route.target }
    private var saved: Bool { library.isFavorite(item) }
    private var transfer: Transfer? { library.transfer(for: item) }
    private var downloadIcon: String {
        guard let transfer else { return "arrow.down.circle" }
        return transfer.savedName == nil ? "clock" : "checkmark.circle"
    }

    private var favoriteIcon: String {
        #if os(iOS)
        saved ? "star.slash" : "star"
        #else
        "star"
        #endif
    }

    var body: some View {
        if let open {
            GlyphButton("查看", "eye") {
                close()
                open()
            }
        }
        if route.canModify {
            GlyphButton(item.kind == "text" ? "编辑" : "重命名", "pencil") {
                close()
                presentation = .edit(route)
            }
        }
        #if os(iOS)
        ShareLink(item: library.text(for: route) ?? route.smbPath) {
            Image(systemName: "square.and.arrow.up")
                .font(.system(size: 21)).frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(strings(item.kind == "text" ? "分享文本" : "分享 SMB 路径"))
        #else
        GlyphButton("分享", "square.and.arrow.up") {
            close()
            presentation = .share(route)
        }
        #endif
        GlyphButton(saved ? "取消收藏" : "收藏", favoriteIcon) {
            close()
            library.toggleFavorite(route)
        }
        #if !os(iOS)
        // The preview symbol catalog has star but not star.slash.
        .overlay {
            if saved {
                Capsule().fill(Color.primary)
                    .frame(width: 24, height: 1.8)
                    .padding(.vertical, 1)
                    .background(surfaces.page, in: Capsule())
                    .rotationEffect(.degrees(45))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
        #endif
        if item.kind != "folder" {
            GlyphButton(transfer?.status ?? "下载", downloadIcon) {
                close()
                library.download(route)
            }
            .disabled(transfer != nil)
        }
        if let remove {
            GlyphButton(removalLabel, "trash") {
                close()
                remove()
            }
        }
    }
}

struct FileSheet: View {
    @Environment(\.strings) private var strings
    let action: FilePresentation
    @Binding var library: FileLibrary
    let close: () -> Void

    var body: some View {
        NavigationStack {
            switch action {
            case .edit(let route):
                FileEditor(route: route, library: $library, close: close)
            case .share(let route):
                SharePreview(route: route, library: library)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button(strings("关闭"), systemImage: "xmark", action: close)
                        }
                    }
            }
        }
        .tint(.primary)
        #if os(iOS)
        .presentationDragIndicator(.visible)
        #endif
    }
}

private struct FileEditor: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    let route: BrowserRoute
    @Binding var library: FileLibrary
    let close: () -> Void
    @State private var name: String
    @State private var text: String
    @State private var issue: String?

    init(route: BrowserRoute, library: Binding<FileLibrary>, close: @escaping () -> Void) {
        self.route = route
        self._library = library
        self.close = close
        self._name = State(initialValue: route.target.name)
        self._text = State(initialValue: library.wrappedValue.text(for: route) ?? "")
    }

    private var isText: Bool { route.target.kind == "text" }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            TextField(strings("名称"), text: $name)
                .padding()
                .background(surfaces.card, in: RoundedRectangle(cornerRadius: 17))
                #if os(iOS)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                #endif
            if let issue {
                Text(strings(issue)).font(.footnote).foregroundStyle(.red)
            }
            if isText {
                TextEditor(text: $text)
                    .scrollContentBackground(.hidden)
                    .padding(13)
                    .background(surfaces.card, in: RoundedRectangle(cornerRadius: 20))
                    .accessibilityLabel(strings("正文"))
            } else {
                Spacer()
            }
        }
        .padding(20)
        .background(surfaces.page.ignoresSafeArea())
        .navigationTitle(strings(isText ? "编辑" : "重命名"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(strings("取消"), systemImage: "xmark", action: close)
            }
            ToolbarItem(placement: .confirmationAction) {
                Button(strings("保存"), systemImage: "checkmark") {
                    issue = library.update(route, name: name, contents: isText ? text : nil)
                    if issue == nil { close() }
                }
                .disabled(!route.canModify || name.allSatisfy { $0.isWhitespace })
            }
        }
    }
}

/// The WebAssembly runtime has no system share sheet. Make the actual payload selectable.
private struct SharePreview: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    let route: BrowserRoute
    let library: FileLibrary

    var body: some View {
        let text = library.text(for: route)
        ScrollView {
            VStack(spacing: 16) {
                IOSFileIcon(entry: route.target, size: .detail)
                Text(route.target.name).font(.headline)
                Text(text ?? route.smbPath)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(18)
                    .background(surfaces.card, in: RoundedRectangle(cornerRadius: 20))
            }
            .padding(20)
        }
        .background(surfaces.page.ignoresSafeArea())
        .navigationTitle(strings(text == nil ? "分享 SMB 路径" : "分享文本"))
        .navigationBarTitleDisplayMode(.inline)
    }
}
