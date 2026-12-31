import SwiftUI

struct FileRow: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    let route: BrowserRoute
    let library: FileLibrary
    var grid = false
    var showLocation = false
    var transfer: Transfer?

    private var file: Entry { route.target }
    private var metadata: String {
        guard file.kind != "folder" else { return file.modified }
        let size = String(file.detail.map { $0 == " " ? "\u{00A0}" : $0 })
        return file.modified + "  ·  " + size
    }

    private var multipleMarks: Bool {
        let flags = [library.isFlagged(file), library.isFavorite(file),
                     library.hasDownload(file), route.isReadOnly]
        return flags.filter { $0 }.count > 1
    }

    var body: some View {
        if grid {
            VStack(spacing: 8) {
                let stackMarks = multipleMarks
                IOSFileIcon(entry: file, size: .grid)
                    .frame(maxWidth: .infinity)
                    .overlay(alignment: .trailing) {
                        if stackMarks {
                            VStack(spacing: 5) { indicators }
                                .font(.caption)
                                .foregroundStyle(surfaces.metadata)
                        }
                    }
                HStack(spacing: 4) {
                    name.font(.subheadline.weight(.semibold))
                    if !stackMarks { marks }
                }
                VStack(spacing: 2) {
                    Text(file.modified).lineLimit(1).minimumScaleFactor(0.78)
                    if file.kind != "folder" {
                        Text(file.detail).lineLimit(1)
                    }
                }
                .font(.caption).monospacedDigit().foregroundStyle(surfaces.metadata)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: 154, alignment: .top)
            .accessibilityElement(children: .combine)
        } else {
            HStack(spacing: 16) {
                IOSFileIcon(entry: file)
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 8) {
                        name.font(.body.weight(.semibold))
                            .frame(maxWidth: .infinity, alignment: .leading)
                        marks
                    }
                    Text(metadata).font(.subheadline).monospacedDigit()
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                        .truncationMode(.middle)
                        .foregroundStyle(surfaces.metadata)
                        .fixedSize(horizontal: false, vertical: true)
                    if let transfer {
                        Label(transfer.directory, systemImage: transfer.savedName == nil ? "folder" : "checkmark.circle")
                            .lineLimit(1).truncationMode(.middle)
                            .font(.footnote).foregroundStyle(surfaces.metadata)
                    } else if showLocation {
                        Text(route.location(in: library))
                            .lineLimit(1).truncationMode(.middle)
                            .font(.footnote).foregroundStyle(surfaces.metadata)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, 9)
            .frame(maxWidth: .infinity, minHeight: showLocation ? 98 : 86, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }

    private var name: some View {
        Text(transfer?.savedName ?? file.name)
            .lineLimit(2)
            .truncationMode(.middle)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var marks: some View {
        HStack(spacing: 8) { indicators }
            .font(grid ? .caption : .body)
            .foregroundStyle(surfaces.metadata)
    }

    @ViewBuilder
    private var indicators: some View {
        if library.isFlagged(file) {
            Image(systemName: "flag.fill").foregroundStyle(.orange).accessibilityLabel(strings("已加旗标"))
        }
        if !showLocation && library.isFavorite(file) {
            Image(systemName: "star.fill").foregroundStyle(.yellow).accessibilityLabel(strings("已收藏"))
        }
        if !showLocation, let record = library.transfer(for: file) {
            Image(systemName: record.savedName == nil ? "clock" : "checkmark.circle")
                .accessibilityLabel(strings(record.status))
        }
        if route.isReadOnly {
            Image(systemName: "eye").accessibilityLabel(strings("只读"))
        }
    }
}

extension BrowserRoute {
    func location(in library: FileLibrary) -> String {
        let duplicate = library.servers.contains { $0.id != server.id && $0.name == server.name }
        let title = duplicate ? "\(server.name)（\(server.address)）" : server.name
        return ([title] + path.dropFirst().dropLast().map(\.name)).joined(separator: " / ")
    }
}

/// Server, browser, favorite and history rows use the same native list behavior.
struct FileList<Item: Identifiable, Row: View>: View {
    @Environment(\.surfaces) private var surfaces
    let items: [Item]
    var insets = EdgeInsets(top: 0, leading: 22, bottom: 0, trailing: 22)
    @ViewBuilder let row: (Item) -> Row

    var body: some View {
        List {
            ForEach(items) { item in
                row(item)
                    .listRowInsets(insets)
                    .listRowBackground(surfaces.page)
                    .listRowSeparator(.hidden)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.interactively)
    }
}
