import SwiftUI

struct Home: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    @Binding var library: FileLibrary
    @Binding var showCards: Bool
    let isVisible: Bool
    let open: (BrowserRoute) -> Void

    @State private var query = ""
    @State private var adding = false
    @State private var editing: Server?
    @State private var removal: Server?

    private var matches: [Server] {
        let term = query.lowercased()
        return library.servers.filter {
            term.isEmpty || $0.name.lowercased().contains(term)
                || $0.address.lowercased().contains(term) || $0.platform.lowercased().contains(term)
        }
    }

    var body: some View {
        if isVisible { page } else { Color.clear }
    }

    private var page: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                QuickSearch(query: $query, subject: "搜索服务器")
                GlyphButton("添加服务器", "plus", size: 25) {
                    adding = true
                }
            }
            .padding(.leading, 18)
            .padding(.trailing, 15)
            .padding(.top, 10)
            .padding(.bottom, 16)

            if matches.isEmpty {
                EmptyFiles(symbol: query.isEmpty ? "server.rack" : "magnifyingglass",
                           description: strings(query.isEmpty ? "没有已保存的服务器" : "没有匹配的服务器"))
            } else {
                servers
            }
        }
        .background(surfaces.page.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .onChange(of: library.servers.count) { previous, current in
            if current > previous { query = "" }
        }
        .sheet(isPresented: $adding) {
            ServerForm(library: $library, presented: $adding)
        }
        .sheet(item: $editing) { server in
            ServerNickname(server: server, library: $library) { editing = nil }
        }
        .confirmationDialog(strings.confirmation("移除", removal?.name ?? ""), isPresented: Binding(
            get: { removal != nil }, set: { if !$0 { removal = nil } }
        ), titleVisibility: .visible) {
            Button(strings("移除"), role: .destructive) {
                if let removal { library.forget(removal) }
                removal = nil
            }
            Button(strings("取消"), role: .cancel) { removal = nil }
        } message: {
            Text(strings("仅移除本机连接和关联记录，电脑上的文件会保留。"))
        }
    }

    private var servers: some View {
        FileList(items: matches, insets: EdgeInsets(top: 7, leading: 18, bottom: 7, trailing: 18)) {
            row($0)
        }
        .refreshable { library.refresh() }
    }

    private func row(_ server: Server) -> some View {
        ActionRow(removalLabel: "移除", quick: .edit { editing = server },
                  remove: { removal = server }, open: { open(.root(server)) }) {
            ServerLine(server: server, card: showCards)
        } commands: { dismiss in
            GlyphButton("打开", "eye") {
                dismiss()
                open(.root(server))
            }
            GlyphButton("编辑名称", "pencil") {
                dismiss()
                editing = server
            }
            if library.servers.first?.id != server.id {
                GlyphButton("移到首位", "arrow.up") {
                    dismiss()
                    library.prioritize(server)
                }
            }
            GlyphButton(showCards ? "切换到列表" : "切换到卡片", showCards ? "list.bullet" : "square.grid.2x2") {
                dismiss()
                showCards.toggle()
            }
            GlyphButton("移除服务器", "trash") {
                dismiss()
                removal = server
            }
        }
    }
}

struct ServerLine: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    let server: Server
    var card = false
    var showStatus = true

    #if os(iOS)
    @Environment(\.dynamicTypeSize) private var typeSize
    #endif

    private var largeText: Bool {
        #if os(iOS)
        typeSize.isAccessibilitySize
        #else
        false
        #endif
    }

    var body: some View {
        HStack(spacing: card ? 16 : 13) {
            if !largeText {
                ServerGlyph(server: server, scale: card ? 1.01 : 0.66)
            }
            VStack(alignment: .leading, spacing: card ? 6 : 4) {
                Text(server.name)
                    .font(card ? .title3.weight(.semibold) : .body.weight(.semibold))
                    .lineLimit(2).truncationMode(.middle)
                if server.name != server.address {
                    Text(server.address)
                        .font(.subheadline).monospacedDigit()
                        .foregroundStyle(surfaces.metadata)
                        .lineLimit(largeText ? 2 : 1).truncationMode(.middle)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if showStatus {
                Circle()
                    .fill(server.online ? Color(rgb: 0x29C56A) : Color(rgb: 0xA6A9B3))
                    .frame(width: 10, height: 10)
                    .accessibilityLabel(strings(server.online ? "在线" : "离线"))
            }
        }
        .padding(.leading, card ? 16 : 1)
        .padding(.trailing, card ? 22 : 5)
        .padding(.vertical, card ? 23 : 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            if card { ServerCardSurface(device: server.device) }
        }
        .accessibilityElement(children: .combine)
    }
}

struct ServerCardSurface: View {
    @Environment(\.surfaces) private var surfaces
    let device: String
    private var tint: Color {
        switch device {
        case "mac": return Color(rgb: 0xAB72F6)
        case "nas": return Color(rgb: 0x8193AD)
        default: return Color(rgb: 0x3997F7)
        }
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 28, style: .continuous)
        shape.fill(surfaces.card)
            .overlay {
                shape.fill(LinearGradient(colors: [tint.opacity(0.085), tint.opacity(0.03), .clear],
                                          startPoint: .topLeading, endPoint: UnitPoint(x: 0.52, y: 0.8)))
            }
            .overlay {
                shape.stroke(Color.white.opacity(surfaces.isDark ? 0.08 : 0.32), lineWidth: 0.7)
            }
            .shadow(color: Color(rgb: 0x202942).opacity(0.06), radius: 3.5, y: 2)
            .allowsHitTesting(false)
    }
}

private struct ServerNickname: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    let server: Server
    @Binding var library: FileLibrary
    let close: () -> Void
    @State private var name = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 25) {
                ServerGlyph(server: server, scale: 1.12)
                TextField(strings("名称"), text: $name)
                    .padding().background(surfaces.card, in: RoundedRectangle(cornerRadius: 17))
                Spacer()
            }
            .padding(22)
            .background(surfaces.page.ignoresSafeArea())
            .navigationTitle(server.address)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(strings("取消"), systemImage: "xmark", action: close)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(strings("保存"), systemImage: "checkmark") {
                        library.renameServer(server, to: name)
                        close()
                    }
                    .disabled(name.allSatisfy { $0.isWhitespace })
                }
            }
        }
        .tint(.primary)
        .onAppear { name = server.name }
        #if os(iOS)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        #endif
    }
}
