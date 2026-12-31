import SwiftUI

@main
struct TailPoolApp: App {
    var body: some Scene {
        WindowGroup { Library() }
    }
}

private enum LibraryTab: Hashable {
    case servers, favorites, transfers, settings
}

struct Library: View {
    @Environment(\.surfaces) private var surfaces
    @State private var library = FileLibrary()
    @State private var serverPath = [BrowserRoute]()
    @State private var savedPath = [BrowserRoute]()
    @State private var transfersPath = [BrowserRoute]()
    @State private var selectedTab = LibraryTab.servers
    @AppStorage("serverCards") private var showCards = true
    @AppStorage("appearance") private var appearance: Appearance = .system
    @AppStorage("appLanguage") private var language: AppLanguage = .system
    #if os(iOS)
    @State private var writeFailed = false
    #endif

    private var strings: AppStrings { AppStrings(language: language.resolved) }
    private var tabInk: Color {
        let dark = appearance.colorScheme.map { $0 == .dark } ?? surfaces.isDark
        return dark ? .white : .black
    }

    // The WebAssembly renderer can lay out obscured roots again on resize.
    // Leave state in each root view and skip just its offscreen content there.
    private func renderRoot(_ tab: LibraryTab, path: [BrowserRoute] = []) -> Bool {
        #if os(iOS)
        true
        #else
        tab == selectedTab && path.isEmpty
        #endif
    }

    var body: some View {
        TabView(selection: $selectedTab) {
            Tab(value: LibraryTab.servers) {
                NavigationStack(path: $serverPath) {
                    Home(library: $library, showCards: $showCards,
                         isVisible: renderRoot(.servers, path: serverPath)) { route in
                        serverPath = route.levels(through: route.path.count - 1)
                    }
                    .navigationDestination(for: BrowserRoute.self) { route in
                        destination(route, in: $serverPath)
                    }
                }
            } label: {
                Image(systemName: "server.rack").foregroundStyle(tabInk).accessibilityLabel(strings("服务器"))
            }
            Tab(value: LibraryTab.favorites) {
                NavigationStack(path: $savedPath) {
                    SavedItems(library: $library, isTransfers: false,
                               isVisible: renderRoot(.favorites, path: savedPath)) { savedPath.append($0) }
                        .navigationDestination(for: BrowserRoute.self) { route in
                            destination(route, in: $savedPath)
                        }
                }
            } label: {
                Image(systemName: "star").foregroundStyle(tabInk).accessibilityLabel(strings("收藏"))
            }
            Tab(value: LibraryTab.transfers) {
                NavigationStack(path: $transfersPath) {
                    SavedItems(library: $library, isTransfers: true,
                               isVisible: renderRoot(.transfers, path: transfersPath)) { transfersPath.append($0) }
                        .navigationDestination(for: BrowserRoute.self) { route in
                            destination(route, in: $transfersPath)
                        }
                }
            } label: {
                Image(systemName: "arrow.up.arrow.down").foregroundStyle(tabInk).accessibilityLabel(strings("传输"))
            }
            Tab(value: LibraryTab.settings) {
                NavigationStack {
                    if renderRoot(.settings) {
                        SettingsScreen(appearance: $appearance, language: $language,
                                       downloads: $library.downloadSettings)
                    } else {
                        Color.clear
                    }
                }
            } label: {
                Image(systemName: "gearshape").foregroundStyle(tabInk).accessibilityLabel(strings("设置"))
            }
        }
        .background(surfaces.page.ignoresSafeArea())
        .tint(.primary)
        .environment(\.strings, strings)
        .preferredColorScheme(appearance.colorScheme)
        #if os(iOS)
        .environment(\.locale, Locale(identifier: language.resolved.rawValue))
        .environment(\.symbolVariants, .none)
        .task(id: library.nextWrite?.id) {
            guard let next = library.nextWrite else { return }
            do {
                let name = try await DownloadWriter.shared.save(next)
                library.finishWrite(next, savedName: name)
            } catch is CancellationError {
                return
            } catch {
                library.finishWrite(next, savedName: nil)
                writeFailed = true
            }
        }
        .alert(strings("存储失败"), isPresented: $writeFailed) {
            Button(strings("好"), role: .cancel) {}
        } message: {
            Text(strings("请检查下载位置和写入权限。"))
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        #endif
    }

    @ViewBuilder
    private func destination(_ route: BrowserRoute, in stack: Binding<[BrowserRoute]>) -> some View {
        #if !os(iOS)
        // The browser runtime evaluates destinations under the top page as well.
        // Avoid rendering hidden, interactive file trees during a drag or a push.
        if route == stack.wrappedValue.last {
            browserDestination(route, in: stack)
        } else {
            Color.clear
        }
        #else
        browserDestination(route, in: stack)
        #endif
    }

    @ViewBuilder
    private func browserDestination(_ route: BrowserRoute, in stack: Binding<[BrowserRoute]>) -> some View {
        if let route = library.resolve(route) {
            if !route.server.online {
                ContentUnavailableView(strings("设备离线"), systemImage: "server.rack")
                    .navigationTitle(route.server.name)
                    .navigationBarTitleDisplayMode(.inline)
                    .background(surfaces.page.ignoresSafeArea())
            } else if route.target.kind == "folder" {
                IOSBrowser(server: route.server, path: route.path, library: $library) { target in
                    if target.path.count > route.path.count {
                        stack.wrappedValue.append(target)
                    } else {
                        stack.wrappedValue = target.levels(through: target.path.count - 1)
                    }
                }
                .onAppear {
                    if route.path.count > 1, route.id == stack.wrappedValue.last?.id,
                       route.id != library.recentFolders.first?.id {
                        library.recordFolder(route)
                    }
                }
            } else {
                FileDetail(route: route, library: $library)
            }
        } else {
            ContentUnavailableView(strings("项目已移除"), systemImage: "trash")
                .background(surfaces.page.ignoresSafeArea())
        }
    }
}

#if DEBUG && os(iOS)
#Preview("服务器") {
    Library()
}

#Preview("服务器 · 深色") {
    Library().preferredColorScheme(.dark)
}

// Use the app's own navigation and list in interactive Xcode previews.
private extension Library {
    init(previewTab: LibraryTab) {
        self.init()
        _selectedTab = State(initialValue: previewTab)
    }

    init(previewing shareID: String?) {
        self.init()
        let server = samples[0]
        let root = server.root
        var levels = [BrowserRoute(server: server, path: [root])]
        if let shareID, let folder = root.children.first(where: { $0.id == shareID }) {
            levels.append(BrowserRoute(server: server, path: [root, folder]))
        }
        _serverPath = State(initialValue: levels)
    }
}

#Preview("设置 · 主题、语言和下载") {
    Library(previewTab: .settings)
}

#Preview("共享文件夹") {
    Library(previewing: nil)
}

#Preview("左滑 · 工作资料") {
    Library(previewing: "pc/work")
}

#Preview("左滑 · 只读软件") {
    Library(previewing: "pc/soft")
}
#endif
