import SwiftUI

extension Color {
    init(rgb: UInt32) {
        self.init(red: Double((rgb >> 16) & 255) / 255,
                  green: Double((rgb >> 8) & 255) / 255,
                  blue: Double(rgb & 255) / 255)
    }
}

/// Vector artwork has no square icon plate, and scales with the list or grid.
struct IOSFileIcon: View {
    let entry: Entry
    enum Size {
        case row, grid, detail

        var scale: CGFloat {
            switch self {
            case .row: return 1.12
            case .grid: return 1.76
            case .detail: return 2.38
            }
        }
    }

    var size: Size = .row

    var body: some View {
        let scale = size.scale
        Group {
            if entry.kind == "folder" {
                FolderArt(scale: scale, kind: entry.shareKind)
            } else {
                DocumentArt(entry: entry, scale: scale)
            }
        }
        .frame(width: 46 * scale, height: 46 * scale)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

/// Empty folders, empty collections and searches share a quiet version of the
/// same folder artwork. The localized description stays available to VoiceOver.
struct EmptyFiles: View {
    @Environment(\.surfaces) private var surfaces
    let symbol: String?
    let description: String

    var body: some View {
        FolderArt(scale: 2.18, kind: nil, emptySymbol: symbol)
            .saturation(0.28)
            .opacity(surfaces.isDark ? 0.62 : 0.56)
            .padding(.bottom, 38)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(description)
    }
}

private struct FolderArt: View {
    let scale: CGFloat
    let kind: SharedFolderKind?
    var emptySymbol: String?

    private var symbol: String? {
        if let emptySymbol { return emptySymbol }
        switch kind {
        case .applications: return "square.grid.2x2"
        case .movies: return "film"
        case .photos: return "photo"
        case .documents: return "doc.text"
        case .downloads: return "arrow.down"
        case nil: return nil
        }
    }

    var body: some View {
        // Draw the fixed layers together so a scrolling list lays out a single icon.
        Canvas { context, _ in
            context.scaleBy(x: scale, y: scale)
            let back = Path { p in
                p.move(to: CGPoint(x: 0, y: 5))
                p.addQuadCurve(to: CGPoint(x: 5, y: 0), control: .zero)
                p.addLine(to: CGPoint(x: 15, y: 0))
                p.addCurve(to: CGPoint(x: 23, y: 4), control1: CGPoint(x: 19, y: 0), control2: CGPoint(x: 19, y: 4))
                p.addLine(to: CGPoint(x: 39, y: 4))
                p.addQuadCurve(to: CGPoint(x: 44, y: 9), control: CGPoint(x: 44, y: 4))
                p.addLine(to: CGPoint(x: 44, y: 29))
                p.addLine(to: CGPoint(x: 0, y: 29))
                p.closeSubpath()
            }
            context.fill(back, with: .linearGradient(
                Gradient(colors: [Color(rgb: 0x6CD6FF), Color(rgb: 0x2F9EFF), Color(rgb: 0x0872DE)]),
                startPoint: .zero, endPoint: CGPoint(x: 44, y: 29)))
            context.fill(Path(roundedRect: CGRect(x: 4, y: 5.8, width: 36, height: 21), cornerRadius: 2.8),
                         with: .color(Color(rgb: 0xC6F2FF)))
            context.fill(Path(roundedRect: CGRect(x: 2.5, y: 7.7, width: 39, height: 20), cornerRadius: 2.8),
                         with: .color(.white.opacity(0.95)))
            let front = Path(roundedRect: CGRect(x: 0, y: 10.4, width: 44, height: 25.6), cornerRadius: 5.5)
            let start = CGPoint(x: 22, y: 10)
            let end = CGPoint(x: 22, y: 36)
            context.fill(front, with: .linearGradient(
                Gradient(colors: [Color(rgb: 0x92DBFF).opacity(0.94), Color(rgb: 0x59BBFF),
                                  Color(rgb: 0x379EFC), Color(rgb: 0x1B83EF)]),
                startPoint: start, endPoint: end))
            context.fill(front, with: .linearGradient(
                Gradient(colors: [.white.opacity(0.29), .white.opacity(0.02), Color(rgb: 0x1960E9).opacity(0.14)]),
                startPoint: CGPoint(x: 0, y: 10), endPoint: CGPoint(x: 44, y: 36)))
            context.stroke(front, with: .linearGradient(
                Gradient(colors: [.white.opacity(0.83), .white.opacity(0.12), Color(rgb: 0x067BE4).opacity(0.42)]),
                startPoint: start, endPoint: end), lineWidth: 0.85)
        }
        .frame(width: 44 * scale, height: 36 * scale)
        .shadow(color: Color(rgb: 0x1A69CE).opacity(0.2), radius: 1.8 * scale, y: 2.1 * scale)
        .overlay {
            if let symbol {
                Image(systemName: symbol)
                    .font(.system(size: 15 * scale, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.93))
                    .shadow(color: Color(rgb: 0x084CBE).opacity(0.18), radius: 0.6 * scale, y: 0.7 * scale)
                    .offset(y: 5.1 * scale)
            }
        }
    }
}

private struct DocumentArt: View {
    let entry: Entry
    let scale: CGFloat

    private var colors: [Color] {
        switch entry.kind {
        case "pdf": return [Color(rgb: 0xFF7067), Color(rgb: 0xE32E3F)]
        case "zip": return [Color(rgb: 0xFFB535), Color(rgb: 0xE87913)]
        case "exe": return [Color(rgb: 0x837CFF), Color(rgb: 0x5246D5)]
        case "image": return [Color(rgb: 0x44DDB3), Color(rgb: 0x0C977B)]
        case "video": return [Color(rgb: 0xC288F9), Color(rgb: 0x9054DE)]
        case "audio": return [Color(rgb: 0xFF89B3), Color(rgb: 0xED4482)]
        case "text": return [Color(rgb: 0x47ACFF), Color(rgb: 0x1673DF)]
        default: return [Color(rgb: 0xA1AABC), Color(rgb: 0x677387)]
        }
    }

    private var badge: String {
        let parts = entry.name.split(separator: ".")
        guard parts.count > 1, let suffix = parts.last, suffix.count <= 4 else { return "FILE" }
        return String(suffix).uppercased()
    }

    var body: some View {
        let s = scale
        let palette = colors
        ZStack(alignment: .topLeading) {
            Canvas { context, _ in
                context.scaleBy(x: s, y: s)
                let paper = Path { p in
                    p.move(to: CGPoint(x: 5, y: 0))
                    p.addLine(to: CGPoint(x: 21, y: 0))
                    p.addLine(to: CGPoint(x: 32, y: 11))
                    p.addLine(to: CGPoint(x: 32, y: 36))
                    p.addQuadCurve(to: CGPoint(x: 27, y: 41), control: CGPoint(x: 32, y: 41))
                    p.addLine(to: CGPoint(x: 5, y: 41))
                    p.addQuadCurve(to: CGPoint(x: 0, y: 36), control: CGPoint(x: 0, y: 41))
                    p.addLine(to: CGPoint(x: 0, y: 5))
                    p.addQuadCurve(to: CGPoint(x: 5, y: 0), control: .zero)
                    p.closeSubpath()
                }
                context.fill(paper, with: .linearGradient(
                    Gradient(colors: [.white, Color(rgb: 0xFBFDFF), Color(rgb: 0xE8EEF7)]),
                    startPoint: .zero, endPoint: CGPoint(x: 17, y: 41)))
                context.stroke(paper, with: .color(Color(rgb: 0xC2CEDD).opacity(0.82)), lineWidth: 0.7)
                let corner = Path { p in
                    p.move(to: CGPoint(x: 21, y: 0))
                    p.addLine(to: CGPoint(x: 21, y: 7))
                    p.addQuadCurve(to: CGPoint(x: 25, y: 11), control: CGPoint(x: 21, y: 11))
                    p.addLine(to: CGPoint(x: 32, y: 11))
                    p.closeSubpath()
                }
                context.fill(corner, with: .linearGradient(
                    Gradient(colors: [Color(rgb: 0xBCCADD), Color(rgb: 0xEFF4FB)]),
                    startPoint: CGPoint(x: 21, y: 11), endPoint: CGPoint(x: 28, y: 3)))

                if entry.kind == "zip" {
                    for i in 0..<6 {
                        let x: CGFloat = i % 2 == 0 ? 11 : 13.7
                        let tooth = CGRect(x: x, y: 0.3 + CGFloat(i) * 2.45, width: 3.2, height: 2.35)
                        context.fill(Path(roundedRect: tooth, cornerRadius: 0.4), with: .color(Color(rgb: 0x9DAFC7)))
                    }
                    let pull = Path(roundedRect: CGRect(x: 11.4, y: 14, width: 5, height: 6), cornerRadius: 1.7)
                    context.stroke(pull, with: .color(Color(rgb: 0x8495AD)), lineWidth: 1.4)
                } else {
                    let lines: [CGFloat] = [10.5, 18, 14]
                    for i in lines.indices {
                        let line = CGRect(x: 5.5, y: 9.5 + CGFloat(i) * 4.1, width: lines[i], height: 1.9)
                        context.fill(Path(roundedRect: line, cornerRadius: 0.95),
                                     with: .color(Color(rgb: i == 0 ? 0xADBFD4 : 0xCCD9E9)))
                    }
                }
            }
            .frame(width: 32 * s, height: 41 * s)
            .shadow(color: Color(rgb: 0x274669).opacity(0.19), radius: 1.5 * s, y: 1.65 * s)

            Text(badge)
                .font(.system(size: 9.5 * s, weight: .bold, design: .rounded))
                .foregroundStyle(.white)
                .minimumScaleFactor(0.72)
                .lineLimit(1)
                .frame(width: 31 * s, height: 14.5 * s)
                .background(LinearGradient(colors: palette, startPoint: .topLeading, endPoint: .bottomTrailing),
                            in: RoundedRectangle(cornerRadius: 4 * s, style: .continuous))
                .shadow(color: palette[1].opacity(0.25), radius: 1.25 * s, y: 1.3 * s)
                .offset(x: -3.5 * s, y: 22 * s)
        }
        .frame(width: 32 * s, height: 41 * s)
        .offset(x: 1.75 * s)
    }
}
