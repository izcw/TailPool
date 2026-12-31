import SwiftUI
#if os(iOS)
import UniformTypeIdentifiers
#endif

struct SettingsScreen: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    @Binding var appearance: Appearance
    @Binding var language: AppLanguage
    @Binding var downloads: DownloadSettings
    @State private var choosingLocation = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(alignment: .leading, spacing: 10) {
                    section("外观主题")
                    HStack(alignment: .top, spacing: 4) {
                        ForEach(Appearance.allCases, id: \.self) { item in
                            themeChoice(item)
                        }
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 20)
                    .background(surfaces.card, in: RoundedRectangle(cornerRadius: 25, style: .continuous))
                }
                languageMenu
                VStack(alignment: .leading, spacing: 10) {
                    section("下载与存储")
                    VStack(spacing: 0) {
                        Button { choosingLocation = true } label: {
                            HStack(spacing: 13) {
                                symbol("folder")
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(strings("下载路径"))
                                    Text(downloads.path)
                                        .font(.subheadline)
                                        .foregroundStyle(surfaces.metadata)
                                        .lineLimit(2).truncationMode(.middle)
                                }
                                Spacer(minLength: 1)
                                Image(systemName: "chevron.right")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(surfaces.metadata)
                            }
                            .padding(.vertical, 16)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Toggle(isOn: $downloads.groupByServer) {
                            HStack(spacing: 13) {
                                symbol("server.rack")
                                Text(strings("按服务器分文件夹"))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .tint(.green)
                        .padding(.vertical, 14)
                    }
                    .padding(.horizontal, 18)
                    .background(surfaces.card, in: RoundedRectangle(cornerRadius: 23, style: .continuous))
                }
                HStack {
                    Text("TailPool 0.7")
                    Spacer()
                    Text(strings("本地演示"))
                }
                .font(.footnote)
                .foregroundStyle(surfaces.metadata)
                .padding(.horizontal, 9)
            }
            .frame(maxWidth: 600)
            .padding(.horizontal, 18)
            .padding(.vertical, 18)
            .frame(maxWidth: .infinity)
        }
        .background(surfaces.page.ignoresSafeArea())
        .navigationTitle(strings("设置"))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $choosingLocation) {
            DownloadLocationSheet(downloads: $downloads) { choosingLocation = false }
        }
        #if os(iOS)
        .sensoryFeedback(.selection, trigger: appearance)
        #endif
    }

    private func section(_ title: String) -> some View {
        Text(strings(title))
            .font(.subheadline.weight(.medium))
            .foregroundStyle(surfaces.metadata)
            .padding(.leading, 9)
    }

    private func symbol(_ name: String) -> some View {
        Image(systemName: name)
            .font(.system(size: 21, weight: .regular))
            .frame(width: 24)
            .accessibilityHidden(true)
    }

    private var languageMenu: some View {
        Menu {
            Picker(strings("语言"), selection: $language) {
                ForEach(AppLanguage.allCases, id: \.self) { option in
                    Text(strings(option.title)).tag(option)
                }
            }
            .pickerStyle(.inline)
        } label: {
            HStack(spacing: 13) {
                symbol("globe")
                Text(strings("语言"))
                Spacer(minLength: 2)
                Text(strings(language.title)).foregroundStyle(surfaces.metadata)
                Image(systemName: "chevron.down")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(surfaces.metadata)
            }
            .padding(.horizontal, 18)
            .frame(maxWidth: .infinity, minHeight: 62)
            .background(surfaces.card, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func themeChoice(_ item: Appearance) -> some View {
        let selected = appearance == item
        return Button { appearance = item } label: {
            VStack(spacing: 11) {
                ThemeSample(appearance: item)
                Text(strings(item.title))
                    .font(.subheadline.weight(selected ? .semibold : .regular))
                    .multilineTextAlignment(.center)
                if selected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 21))
                        .foregroundStyle(.blue)
                        .frame(width: 22, height: 22)
                } else {
                    Circle().stroke(Color.secondary.opacity(0.4), lineWidth: 1.35)
                        .frame(width: 20, height: 20)
                        .padding(1)
                }
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(strings(item.title))
        #if os(iOS)
        .accessibilityAddTraits(selected ? .isSelected : [])
        #endif
    }
}

/// A tiny daylight / night preview. The system setting shows both halves.
private struct ThemeSample: View {
    let appearance: Appearance

    var body: some View {
        Canvas { context, _ in
            let rect = CGRect(x: 1, y: 1, width: 53, height: 87)
            let screen = Path(roundedRect: rect, cornerRadius: 13)
            let night = appearance == .dark
            paint(in: &context, screen: screen, dark: night)
            if appearance == .system {
                var right = context
                right.clip(to: Path(CGRect(x: 27.5, y: 0, width: 28, height: 89)))
                paint(in: &right, screen: screen, dark: true)
            }
            context.stroke(screen, with: .color(Color.gray.opacity(0.34)), lineWidth: 0.8)
        }
        .frame(width: 55, height: 89)
        .accessibilityHidden(true)
    }

    private func paint(in context: inout GraphicsContext, screen: Path, dark: Bool) {
        var scene = context
        scene.clip(to: screen)
        let sky = dark ? [Color(rgb: 0x121835), Color(rgb: 0x5367BC)] :
                         [Color(rgb: 0xDCF0FF), Color(rgb: 0x99D5FF)]
        scene.fill(screen, with: .linearGradient(Gradient(colors: sky), startPoint: .zero,
                                                endPoint: CGPoint(x: 22, y: 80)))
        scene.fill(Path(ellipseIn: CGRect(x: 13, y: 17, width: 16, height: 16)),
                   with: .color(dark ? Color(rgb: 0xB8CDFF) : .white))
        let hill = Path { p in
            p.move(to: CGPoint(x: 0, y: 56))
            p.addCurve(to: CGPoint(x: 56, y: 29), control1: CGPoint(x: 41, y: 56), control2: CGPoint(x: 23, y: 30))
            p.addLine(to: CGPoint(x: 56, y: 89))
            p.addLine(to: CGPoint(x: 0, y: 89))
            p.closeSubpath()
        }
        let glow = dark ? [Color(rgb: 0x7785F5), Color(rgb: 0x292E6C)] :
                          [Color(rgb: 0x87C8FF), Color(rgb: 0x3F83EF)]
        scene.fill(hill, with: .linearGradient(Gradient(colors: glow), startPoint: CGPoint(x: 55, y: 32),
                                               endPoint: CGPoint(x: 16, y: 70)))
        let wave = Path { p in
            p.move(to: CGPoint(x: 0, y: 38))
            p.addCurve(to: CGPoint(x: 56, y: 69), control1: CGPoint(x: 26, y: 45), control2: CGPoint(x: 20, y: 68))
            p.addLine(to: CGPoint(x: 56, y: 89))
            p.addLine(to: CGPoint(x: 0, y: 89))
            p.closeSubpath()
        }
        let base = dark ? [Color(rgb: 0x525BB5), Color(rgb: 0x121939)] :
                          [Color(rgb: 0xF8FCFF), Color(rgb: 0x88B9FF)]
        scene.fill(wave, with: .linearGradient(Gradient(colors: base), startPoint: CGPoint(x: 8, y: 44),
                                               endPoint: CGPoint(x: 31, y: 84)))
    }
}

private struct DownloadLocationSheet: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    @Binding var downloads: DownloadSettings
    let close: () -> Void
    @State private var name = ""
    @State private var unavailable = false
    #if os(iOS)
    @State private var chooseInFiles = false
    #endif

    private var trimmed: String {
        let tail = name.drop(while: { $0.isWhitespace }).reversed()
        return String(tail.drop(while: { $0.isWhitespace }).reversed())
    }

    private var valid: Bool { DownloadSettings.validName(trimmed) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(spacing: 0) {
                        if downloads.usesFiles || (!downloads.folder.isEmpty && downloads.folder != "Downloads") {
                            folderRow(downloads.path, active: true, action: close)
                        }
                        folderRow("TailPool / Downloads",
                                  active: !downloads.usesFiles && downloads.folder == "Downloads") {
                            select("Downloads")
                        }
                        folderRow("TailPool", active: !downloads.usesFiles && downloads.folder.isEmpty) {
                            select("")
                        }
                        #if os(iOS)
                        folderRow(strings("在“文件”中选择"), active: false, symbol: "folder.badge.plus") {
                            chooseInFiles = true
                        }
                        #endif
                    }
                    .padding(.horizontal, 17)
                    .background(surfaces.card, in: RoundedRectangle(cornerRadius: 22, style: .continuous))

                    VStack(alignment: .leading, spacing: 9) {
                        Text(strings("新建子文件夹"))
                            .font(.subheadline).foregroundStyle(surfaces.metadata)
                            .padding(.leading, 9)
                        HStack(spacing: 6) {
                            Text("TailPool /").foregroundStyle(surfaces.metadata)
                            TextField(strings("文件夹名称"), text: $name)
                                .onSubmit { if valid { select(trimmed) } }
                                #if os(iOS)
                                .submitLabel(.done)
                                .autocorrectionDisabled()
                                #endif
                            GlyphButton("使用此文件夹", "checkmark") { select(trimmed) }
                                .disabled(!valid)
                        }
                        .padding(.leading, 17)
                        .padding(.trailing, 8)
                        .frame(minHeight: 60)
                        .background(surfaces.card, in: RoundedRectangle(cornerRadius: 20))
                        if !name.isEmpty && !valid {
                            Text(strings("文件夹名称无效")).font(.footnote).foregroundStyle(.red).padding(.leading, 9)
                        }
                    }
                }
                .frame(maxWidth: 600)
                .padding(20)
            }
            .background(surfaces.page.ignoresSafeArea())
            .navigationTitle(strings("下载位置"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(strings("关闭"), systemImage: "xmark", action: close)
                }
            }
            #if os(iOS)
            .fileImporter(isPresented: $chooseInFiles, allowedContentTypes: [.folder]) { result in
                do {
                    try downloads.chooseFolder(result.get())
                    close()
                } catch {
                    unavailable = true
                }
            }
            .alert(strings("无法访问该文件夹，请重新选择。"), isPresented: $unavailable) {
                Button(strings("好"), role: .cancel) {}
            }
            #endif
        }
        .tint(.primary)
        #if os(iOS)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        #endif
    }

    private func select(_ folder: String) {
        downloads.useLocalFolder(folder)
        close()
    }

    private func folderRow(_ label: String, active: Bool, symbol: String = "folder",
                           action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.title3)
                Text(label).multilineTextAlignment(.leading).lineLimit(2).truncationMode(.middle)
                Spacer(minLength: 1)
                if active { Image(systemName: "checkmark").foregroundStyle(.blue) }
            }
            .frame(maxWidth: .infinity, minHeight: 58)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        #if os(iOS)
        .accessibilityAddTraits(active ? .isSelected : [])
        #endif
    }
}
