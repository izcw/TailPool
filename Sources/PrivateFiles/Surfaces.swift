import SwiftUI
#if os(iOS)
import UIKit
#endif

/// Derive colors from the active SwiftUI presentation, including sheets.
struct Surfaces {
    let isDark: Bool

    // A single continuous page, including the background behind every List.
    var page: Color { Color(rgb: isDark ? 0x0D0D10 : 0xF5F5F7) }
    var card: Color { isDark ? Color(rgb: 0x1D1D21) : .white }

    var metadata: Color {
        #if os(iOS)
        Color(uiColor: UIColor { appearance in
            if appearance.accessibilityContrast == .high { return .label }
            if appearance.userInterfaceStyle == .dark {
                return UIColor(red: 185/255, green: 187/255, blue: 196/255, alpha: 1)
            }
            return UIColor(red: 103/255, green: 106/255, blue: 116/255, alpha: 1)
        })
        #else
        Color(rgb: isDark ? 0xB9BBC4 : 0x676A74)
        #endif
    }
}

extension EnvironmentValues {
    var surfaces: Surfaces { Surfaces(isDark: colorScheme == .dark) }
}

struct GlyphButton: View {
    @Environment(\.strings) private var strings
    let label: String
    let symbol: String
    let size: CGFloat
    let action: () -> Void

    init(_ label: String, _ symbol: String, size: CGFloat = 21, action: @escaping () -> Void) {
        self.label = label
        self.symbol = symbol
        self.size = size
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: size, weight: .regular))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(strings(label))
    }
}

struct QuickSearch: View {
    @Environment(\.strings) private var strings
    @Environment(\.surfaces) private var surfaces
    @Binding var query: String
    let subject: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 20, weight: .medium)).foregroundStyle(.primary)
                .accessibilityHidden(true)
            TextField(strings("搜索"), text: $query, prompt: Text(strings("搜索")).foregroundColor(surfaces.metadata))
                .accessibilityLabel(strings(subject))
                #if os(iOS)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                #endif
            if !query.isEmpty {
                GlyphButton("清除搜索", "xmark") { query = "" }
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.leading, 17)
        .padding(.trailing, query.isEmpty ? 15 : 3)
        .frame(maxWidth: .infinity, minHeight: 48)
        .glassEffect(.regular, in: Capsule())
    }
}
