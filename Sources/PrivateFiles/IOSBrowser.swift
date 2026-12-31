import SwiftUI
#if os(iOS)
import Foundation
#endif

@MainActor
struct IOSBrowser: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    let server: Server
    let path: [Entry]
    @Binding var library: FileLibrary
    let navigate: (BrowserRoute) -> Void

    private enum Layout: String { case list, grid }
    private enum Sort: String { case original, ascending, descending, modified }

    @State private var query = ""
    @State private var selecting = false
    @State private var removal: BrowserRoute?
    @State private var presentation: FilePresentation?
    @State private var selected = Set<String>()
    #if os(iOS)
    @AppStorage("browserLayout") private var layout: Layout = .list
    @AppStorage("browserSort") private var sort: Sort = .original
    @ScaledMetric(relativeTo: .body) private var columnWidth: CGFloat = 104
    #else
    @State private var layout: Layout = .list
    @State private var sort: Sort = .original
    private let columnWidth: CGFloat = 104
    #endif

    private var folder: Entry { path.last ?? server.root }

    private var isRoot: Bool { path.count == 1 }
    private var isGrid: Bool { layout == .grid && !selecting }

    private var selectedRoutes: [BrowserRoute] {
        folder.children.filter { selected.contains($0.id) }
            .map { BrowserRoute(server: server, path: path + [$0]) }
    }

    private func finishSelection() {
        selected.removeAll()
        selecting = false
    }

    private var entries: [Entry] {
        let items = folder.children.filter { entry in
            #if os(iOS)
            query.isEmpty || entry.name.localizedStandardContains(query)
            #else
            query.isEmpty || entry.name.lowercased().contains(query.lowercased())
            #endif
        }
        guard sort != .original else { return items }
        return items.sorted { left, right in
            if (left.kind == "folder") != (right.kind == "folder") {
                return left.kind == "folder"
            }
            if sort == .modified { return left.modified > right.modified }
            #if os(iOS)
            let order = left.name.localizedStandardCompare(right.name)
            return sort == .ascending ? order == .orderedAscending : order == .orderedDescending
            #else
            let a = left.name.lowercased(), b = right.name.lowercased()
            return sort == .ascending ? a < b : a > b
            #endif
        }
    }

    var body: some View {
        let items = entries
        Group {
            if selecting {
                selectionList(items)
            } else if items.isEmpty {
                EmptyFiles(symbol: query.isEmpty ? nil : "magnifyingglass",
                           description: strings(query.isEmpty ? "此文件夹为空" : "没有匹配的项目"))
            } else if isGrid {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: columnWidth), spacing: 12)], spacing: 18) {
                        ForEach(items) { item in link(to: item) }
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 22)
                }
            } else {
                FileList(items: items) { item in link(to: item) }
            }
        }
        .background(surfaces.page.ignoresSafeArea())
        .navigationTitle(selecting ? strings.selection(selected.count) : folder.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if selecting {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(strings("完成"), systemImage: "checkmark") { finishSelection() }
                }
            } else {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(strings(isGrid ? "列表视图" : "网格视图"),
                           systemImage: isGrid ? "list.bullet" : "square.grid.2x2") {
                        layout = isGrid ? .list : .grid
                    }
                }
                ToolbarItem(placement: .topBarTrailing) { displayMenu }
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Text(strings("搜索")))
        .onChange(of: query) { _, _ in
            if selecting { selected.removeAll() }
        }
        .sheet(item: $presentation) { action in
            FileSheet(action: action, library: $library) { presentation = nil }
        }
        .confirmationDialog(strings.confirmation("删除", removal?.target.name ?? ""), isPresented: Binding(
            get: { removal != nil }, set: { if !$0 { removal = nil } }
        ), titleVisibility: .visible) {
            Button(strings("删除"), role: .destructive) {
                if let removal { library.delete(removal) }
                removal = nil
            }
            Button(strings("取消"), role: .cancel) { removal = nil }
        } message: {
            if removal?.target.kind == "folder" {
                Text(strings("此文件夹中的所有项目也将删除。"))
            }
        }
        #if os(iOS)
        .sensoryFeedback(.selection, trigger: selected.count)
        #endif
    }

    private func route(for item: Entry) -> BrowserRoute {
        BrowserRoute(server: server, path: path + [item])
    }

    private func link(to entry: Entry) -> some View {
        let route = route(for: entry)
        let remove: (() -> Void)? = route.canModify ? { removal = route } : nil
        let flag = QuickAction.flag(isSet: library.isFlagged(entry)) { library.toggleFlag(route) }
        return ActionRow(grid: isGrid, quick: flag, remove: remove, open: { navigate(route) }) {
            FileRow(route: route, library: library, grid: isGrid)
        } commands: { close in
            FileActions(route: route, library: $library, presentation: $presentation,
                        open: { navigate(route) }, remove: remove, close: close)
        }
    }

    private var displayMenu: some View {
        Menu {
            Button(strings("选择项目"), systemImage: "checkmark.circle") {
                selecting = true
            }
            .disabled(entries.isEmpty)
            Divider()
            Picker(strings("排序"), selection: $sort) {
                Label(strings("默认排序"), systemImage: "arrow.up.arrow.down").tag(Sort.original)
                Label(strings("名称升序"), systemImage: "arrow.up").tag(Sort.ascending)
                Label(strings("名称降序"), systemImage: "arrow.down").tag(Sort.descending)
                Label(strings("最近修改"), systemImage: "clock").tag(Sort.modified)
            }
            .pickerStyle(.inline)
            if !isRoot {
                Divider()
                Button(strings(library.isFavorite(folder) ? "取消收藏" : "收藏"), systemImage: "star") {
                    library.toggleFavorite(BrowserRoute(server: server, path: path))
                }
                if path.count > 2 {
                    Button(server.name, systemImage: "server.rack") {
                        navigate(.root(server))
                    }
                }
            }
        } label: {
            Label(strings("显示选项与排序"), systemImage: "ellipsis")
        }
    }

    private func selectionList(_ items: [Entry]) -> some View {
        VStack(spacing: 0) {
            selectionTools
            #if os(iOS)
            List(selection: $selected) {
                ForEach(items) { item in
                    FileRow(route: route(for: item), library: library)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                        .tag(item.id)
                }
            }
            .environment(\.editMode, .constant(.active))
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            #else
            FileList(items: items) { item in
                let checked = selected.contains(item.id)
                Button {
                    if checked { selected.remove(item.id) } else { selected.insert(item.id) }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: checked ? "checkmark.circle" : "circle").font(.title3)
                        FileRow(route: route(for: item), library: library)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(strings(checked ? "已选" : "未选"))
            }
            #endif
        }
    }

    private var selectionTools: some View {
        let routes = selectedRoutes
        let all = !entries.isEmpty && entries.allSatisfy { selected.contains($0.id) }
        return HStack(spacing: 5) {
            GlyphButton(all ? "全不选" : "全选", all ? "checkmark.circle" : "circle") {
                selected = all ? [] : Set(entries.map(\.id))
            }
            .disabled(entries.isEmpty)
            Spacer()
            GlyphButton("收藏", "star") {
                library.saveFavorites(routes)
                finishSelection()
            }
            .disabled(routes.isEmpty)
            if !isRoot {
                GlyphButton("下载", "arrow.down.circle") {
                    for route in routes { library.download(route) }
                    finishSelection()
                }
                .disabled(routes.isEmpty || routes.contains { $0.target.kind == "folder" })
            }
        }
        .padding(.horizontal, 10)
    }
}
