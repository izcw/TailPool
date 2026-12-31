import SwiftUI

/// A local flag and editing a saved connection share the orange action position.
enum QuickAction {
    case flag(isSet: Bool, toggle: () -> Void)
    case edit(() -> Void)

    var title: String {
        switch self {
        case .flag(let isSet, _): return isSet ? "取消旗标" : "旗标"
        case .edit: return "编辑"
        }
    }

    var symbol: String {
        switch self {
        case .flag(let isSet, _): return isSet ? "flag" : "flag.fill"
        case .edit: return "pencil"
        }
    }

    func perform() {
        switch self {
        case .flag(_, let toggle): toggle()
        case .edit(let edit): edit()
        }
    }
}

/// Only List rows get Apple's trailing swipe actions. A grid item offers its
/// commands on long press and never competes with vertical scrolling.
struct ActionRow<Content: View, Commands: View>: View {
    @Environment(\.strings) private var strings
    var removalLabel = "删除"
    var grid = false
    let quick: QuickAction
    let remove: (() -> Void)?
    let open: () -> Void
    @ViewBuilder let content: () -> Content
    @ViewBuilder let commands: (_ dismiss: @escaping () -> Void) -> Commands
    @State private var showing = false

    var body: some View {
        if grid {
            item
        } else {
            item
                .frame(maxWidth: .infinity, alignment: .leading)
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    // The first action sits at the trailing edge. File and server
                    // deletion are confirmed by their parent before changing data.
                    if let remove {
                        Button(strings(removalLabel), systemImage: "trash", action: remove)
                            .tint(.red)
                    }
                    Button(strings(quick.title), systemImage: quick.symbol, action: quick.perform)
                        .tint(.orange)
                    Button(strings("更多"), systemImage: "ellipsis.circle.fill") { showing = true }
                        .tint(.gray)
                }
        }
    }

    private var item: some View {
        Button {
            if !showing { open() }
        } label: {
            content().contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onLongPressGesture { showing = true }
        #if os(iOS)
        .accessibilityAction(named: strings("更多操作")) { showing = true }
        .sensoryFeedback(.impact(weight: .light), trigger: showing) { _, new in new }
        #endif
        .popover(isPresented: $showing) {
            HStack(spacing: 1) {
                commands { showing = false }
                if grid {
                    GlyphButton(quick.title, quick.symbol) {
                        showing = false
                        quick.perform()
                    }
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .tint(.primary)
            .presentationCompactAdaptation(.popover)
        }
    }
}
