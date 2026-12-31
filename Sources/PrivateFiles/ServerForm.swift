import SwiftUI

struct ServerForm: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    @Binding var library: FileLibrary
    @Binding var presented: Bool
    @State private var name = ""
    @State private var address = ""
    @State private var device = "pc"

    #if os(iOS)
    @FocusState private var addressFocused: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    #endif

    private func trim(_ input: String) -> String {
        let tail = input.drop(while: { $0.isWhitespace }).reversed()
        return String(tail.drop(while: { $0.isWhitespace }).reversed())
    }

    private var host: String {
        let raw = trim(address)
        var value = raw.lowercased().hasPrefix("smb://") ? String(raw.dropFirst(6)) : raw
        if value.hasSuffix("/") { value.removeLast() }
        if value.hasSuffix(":445") && value.filter({ $0 == ":" }).count == 1 {
            value.removeLast(4)
        }
        return value
    }

    private var issue: String? {
        if trim(address).isEmpty { return nil }
        if host.contains("@") { return "请不要在地址中填写账号或密码。" }
        if host.contains("/") || host.contains("\\") {
            return "请只填写服务器地址，添加后再选择共享文件夹。"
        }
        if host.isEmpty || host.contains(where: { $0.isWhitespace || "?#".contains($0) }) {
            return "请填写 IP 地址或主机名，例如 100.86.12.30。"
        }
        if host.filter({ $0 == ":" }).count == 1 {
            return "此预览使用 SMB 默认端口 445。"
        }
        if host.contains(".") && host.allSatisfy({ $0.isNumber || $0 == "." }) {
            let parts = host.split(separator: ".", omittingEmptySubsequences: false)
            if parts.count != 4 || !parts.allSatisfy({ UInt8($0) != nil }) {
                return "请检查 IPv4 地址，每一段应为 0 到 255。"
            }
        }
        if library.contains(address: host) { return "此地址已在服务器列表中。" }
        return nil
    }

    private var disabled: Bool { host.isEmpty || issue != nil }
    private var server: Server {
        Server(id: "manual:" + host.lowercased(), name: trim(name).isEmpty ? host : trim(name),
               address: host, device: device, online: true)
    }

    private func add() {
        guard !disabled else { return }
        library.add(server)
        presented = false
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 25) {
                    manual
                    discovery
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 18)
            }
            .background(surfaces.page.ignoresSafeArea())
            .navigationTitle(strings("添加服务器"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(strings("取消"), systemImage: "xmark") { presented = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(strings("添加"), systemImage: "checkmark", action: add)
                        .disabled(disabled)
                }
            }
            #if os(iOS)
            .refreshable { library.refresh() }
            .scrollDismissesKeyboard(.interactively)
            #endif
        }
        .tint(.primary)
        #if os(iOS)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        #endif
    }

    private var manual: some View {
        VStack(alignment: .leading, spacing: 13) {
            Picker(strings("设备类型"), selection: $device) {
                Text("Windows").tag("pc")
                Text("Mac").tag("mac")
                Text("NAS").tag("nas")
            }
            .pickerStyle(.segmented)
            HStack(spacing: 16) {
                #if os(iOS)
                if !typeSize.isAccessibilitySize { ServerGlyph(server: server, scale: 0.82) }
                #else
                ServerGlyph(server: server, scale: 0.82)
                #endif
                VStack(alignment: .leading, spacing: 0) {
                    TextField(strings("名称（可选）"), text: $name,
                              prompt: Text(strings("名称（可选）")).foregroundColor(surfaces.metadata))
                        .font(.body.weight(.semibold))
                        .frame(minHeight: 44)
                        #if os(iOS)
                        .submitLabel(.next)
                        .onSubmit { addressFocused = true }
                        #endif
                    TextField(strings("IP 地址或主机名"), text: $address,
                              prompt: Text(strings("IP 地址或主机名")).foregroundColor(surfaces.metadata))
                        .font(.subheadline).monospacedDigit()
                        .frame(minHeight: 44)
                        #if os(iOS)
                        .keyboardType(.URL)
                        .focused($addressFocused)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit { add() }
                        #endif
                }
                .frame(maxWidth: .infinity)
            }
            .padding(.horizontal, 17)
            .padding(.vertical, 9)
            .background { ServerCardSurface(device: device) }
            if let issue {
                Text(strings(issue)).font(.footnote).foregroundStyle(.red).padding(.horizontal, 10)
            }
        }
    }

    private var discovery: some View {
        VStack(spacing: 3) {
            HStack {
                Text(strings("发现设备")).font(.headline)
                Spacer()
                GlyphButton("刷新设备", "arrow.clockwise") { library.refresh() }
                    #if os(iOS)
                    .symbolEffect(.rotate, value: library.refreshCount)
                    #endif
            }
            ForEach(library.discovered) { server in
                Button {
                    library.add(server)
                    presented = false
                } label: {
                    HStack(spacing: 8) {
                        ServerLine(server: server, showStatus: false)
                        Image(systemName: "plus").font(.system(size: 21))
                            .frame(width: 44, height: 44)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(strings("添加") + " " + server.name + " " + server.address)
            }
            if library.discovered.isEmpty {
                Text(strings("未发现新设备")).font(.subheadline).foregroundStyle(surfaces.metadata)
                    .padding(.vertical, 15)
            }
        }
        .padding(.leading, 5)
    }
}
