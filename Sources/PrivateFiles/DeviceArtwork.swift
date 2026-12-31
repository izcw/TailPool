import SwiftUI

/// The display, stand and enclosure are the artwork, with no background tile.
struct ServerGlyph: View {
    let server: Server
    var scale: CGFloat = 0.75

    private var laptop: Bool { server.device == "mac" }
    private var metal: LinearGradient {
        LinearGradient(colors: [Color(rgb: 0x8B909C), Color(rgb: 0xE5E8EE), Color(rgb: 0xBFC4CD),
                                Color(rgb: 0x8B909B)], startPoint: .leading, endPoint: .trailing)
    }

    var body: some View {
        Group {
            if server.device == "nas" {
                StorageArt(s: scale)
            } else {
                computer
            }
        }
        .frame(width: 92 * scale, height: 66 * scale)
        .shadow(color: Color.black.opacity(0.12), radius: 1.6 * scale, y: 1.8 * scale)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private var computer: some View {
        let s = scale
        return VStack(spacing: 0) {
            ZStack(alignment: .top) {
                DesktopWallpaper(laptop: laptop, scale: s)
                    .clipShape(RoundedRectangle(cornerRadius: 2.1*s))
                    .padding(laptop ? 2.1*s : 2.55*s)
                    .background(Color(rgb: 0x1A1C22), in: RoundedRectangle(cornerRadius: 4.4*s))
                    .overlay {
                        RoundedRectangle(cornerRadius: 4.4*s)
                            .stroke(Color(rgb: 0x707580), lineWidth: 0.65*s)
                    }
                if laptop {
                    Capsule().fill(Color(rgb: 0x191A1F)).frame(width: 10*s, height: 3.1*s)
                }
            }
            if laptop {
                ZStack(alignment: .top) {
                    Capsule().fill(metal).frame(width: 91*s, height: 4.3*s)
                    Capsule().fill(Color(rgb: 0x91949B)).frame(width: 13*s, height: 1.5*s)
                }
            } else {
                Rectangle()
                    .fill(LinearGradient(colors: [Color(rgb: 0x808590), Color(rgb: 0xD0D5DB)],
                                         startPoint: .top, endPoint: .bottom))
                    .frame(width: 13*s, height: 9*s)
                Capsule().fill(metal).frame(width: 36*s, height: 3*s)
            }
        }
    }
}

private struct DesktopWallpaper: View {
    let laptop: Bool
    let scale: CGFloat

    var body: some View {
        Canvas { context, size in
            // The same artwork fits the card, compact list and connection sheet.
            context.scaleBy(x: size.width / 100, y: size.height / 60)
            if laptop { sunset(&context) } else { tide(&context) }
        }
        .frame(width: scale * (laptop ? 71 : 77), height: scale * (laptop ? 45 : 44))
    }

    private func tide(_ ctx: inout GraphicsContext) {
        ctx.fill(Path(CGRect(x: 0, y: 0, width: 100, height: 60)), with: .linearGradient(
            Gradient(colors: [Color(rgb: 0xCEEFFF), Color(rgb: 0x7DBCFB), Color(rgb: 0x3175DF)]),
            startPoint: .zero, endPoint: CGPoint(x: 94, y: 59)))
        // Three translucent folds of a blue ribbon.
        for index in 0..<3 {
            let d = CGFloat(index)
            let fold = Path { p in
                p.move(to: CGPoint(x: 2 + 10*d, y: 61))
                p.addCurve(to: CGPoint(x: 65 + 9*d, y: 5 + d*9),
                           control1: CGPoint(x: 37 + 10*d, y: 59),
                           control2: CGPoint(x: 32 + 10*d, y: -4 + d*11))
                p.addCurve(to: CGPoint(x: 101, y: 30 + 7*d),
                           control1: CGPoint(x: 80 + 6*d, y: 9 + d*8),
                           control2: CGPoint(x: 83 + 7*d, y: 26 + d*10))
                p.addLine(to: CGPoint(x: 101, y: 61))
                p.closeSubpath()
            }
            ctx.fill(fold, with: .linearGradient(
                Gradient(colors: [Color(rgb: 0x7EE8FF), Color(rgb: 0x168DF4),
                                  Color(rgb: 0x194FCB), Color(rgb: 0x112987)]),
                startPoint: CGPoint(x: 50 + 7*d, y: 6 + 9*d), endPoint: CGPoint(x: 79 + 7*d, y: 40 + 7*d)))
            ctx.stroke(fold, with: .color(.white.opacity(0.36)), lineWidth: 0.7)
        }
        let surf = Path { p in
            p.move(to: CGPoint(x: 0, y: 13))
            p.addCurve(to: CGPoint(x: 51, y: 37),
                       control1: CGPoint(x: 25, y: 10), control2: CGPoint(x: 27, y: 46))
            p.addCurve(to: CGPoint(x: 100, y: 24),
                       control1: CGPoint(x: 72, y: 31), control2: CGPoint(x: 69, y: 5))
            p.addCurve(to: CGPoint(x: 87, y: 60),
                       control1: CGPoint(x: 73, y: 21), control2: CGPoint(x: 79, y: 54))
            p.addLine(to: CGPoint(x: 0, y: 60))
            p.closeSubpath()
        }
        ctx.fill(surf, with: .linearGradient(Gradient(colors: [Color(rgb: 0xD6F9FF), Color(rgb: 0x2BC6FB),
                                                              Color(rgb: 0x1262EA), Color(rgb: 0x0B3896)]),
                                             startPoint: CGPoint(x: 50, y: 26), endPoint: CGPoint(x: 58, y: 63)))
        let edge = Path { p in
            p.move(to: CGPoint(x: 0, y: 29))
            p.addCurve(to: CGPoint(x: 100, y: 41), control1: CGPoint(x: 38, y: 4),
                       control2: CGPoint(x: 41, y: 93))
            p.addLine(to: CGPoint(x: 100, y: 60))
            p.addLine(to: CGPoint(x: 0, y: 60))
            p.closeSubpath()
        }
        ctx.fill(edge, with: .linearGradient(Gradient(colors: [Color(rgb: 0x163DC5), Color(rgb: 0x258AFF),
                                                              Color(rgb: 0x89E9FF)]),
                                             startPoint: CGPoint(x: 13, y: 55), endPoint: CGPoint(x: 64, y: 24)))
    }

    private func sunset(_ ctx: inout GraphicsContext) {
        let sky = Gradient(colors: [Color(rgb: 0x6951C9), Color(rgb: 0xDE87E1),
                                    Color(rgb: 0xFF9789), Color(rgb: 0xFFDA9E)])
        ctx.fill(Path(CGRect(x: 0, y: 0, width: 100, height: 60)),
                 with: .linearGradient(sky, startPoint: CGPoint(x: 28, y: -8), endPoint: CGPoint(x: 42, y: 37)))
        ctx.fill(Path(ellipseIn: CGRect(x: 60, y: 14, width: 17, height: 17)),
                 with: .color(Color(rgb: 0xFFF0CD)))
        let far = Path { p in
            p.move(to: CGPoint(x: 0, y: 35))
            p.addCurve(to: CGPoint(x: 46, y: 30), control1: CGPoint(x: 14, y: 36),
                       control2: CGPoint(x: 28, y: 19))
            p.addCurve(to: CGPoint(x: 100, y: 16), control1: CGPoint(x: 63, y: 42),
                       control2: CGPoint(x: 84, y: 10))
            p.addLine(to: CGPoint(x: 100, y: 60))
            p.addLine(to: CGPoint(x: 0, y: 60))
            p.closeSubpath()
        }
        ctx.fill(far, with: .linearGradient(Gradient(colors: [Color(rgb: 0xCF58AF), Color(rgb: 0xFF92AD)]),
                                            startPoint: CGPoint(x: 72, y: 13), endPoint: CGPoint(x: 75, y: 45)))
        let near = Path { p in
            p.move(to: CGPoint(x: 0, y: 14))
            p.addCurve(to: CGPoint(x: 42, y: 31), control1: CGPoint(x: 18, y: 14),
                       control2: CGPoint(x: 19, y: 37))
            p.addCurve(to: CGPoint(x: 100, y: 50), control1: CGPoint(x: 69, y: 24),
                       control2: CGPoint(x: 72, y: 55))
            p.addLine(to: CGPoint(x: 100, y: 60))
            p.addLine(to: CGPoint(x: 0, y: 60))
            p.closeSubpath()
        }
        ctx.fill(near, with: .linearGradient(Gradient(colors: [Color(rgb: 0x7652D2), Color(rgb: 0xA157F0),
                                                              Color(rgb: 0xF784C8)]),
                                             startPoint: CGPoint(x: 23, y: 39), endPoint: CGPoint(x: 57, y: 21)))
        let ridge = Path { p in
            p.move(to: CGPoint(x: 0, y: 35))
            p.addCurve(to: CGPoint(x: 52, y: 47), control1: CGPoint(x: 15, y: 30),
                       control2: CGPoint(x: 34, y: 55))
            p.addCurve(to: CGPoint(x: 100, y: 29), control1: CGPoint(x: 78, y: 38),
                       control2: CGPoint(x: 79, y: 22))
            p.addLine(to: CGPoint(x: 100, y: 60))
            p.addLine(to: CGPoint(x: 0, y: 60))
            p.closeSubpath()
        }
        ctx.fill(ridge, with: .linearGradient(Gradient(colors: [Color(rgb: 0x982AD3), Color(rgb: 0x5231B9),
                                                               Color(rgb: 0x2D256F)]),
                                              startPoint: CGPoint(x: 20, y: 26), endPoint: CGPoint(x: 57, y: 64)))
    }
}

private struct StorageArt: View {
    let s: CGFloat

    var body: some View {
        HStack(spacing: 2*s) {
            ForEach(0..<4) { _ in
                VStack(spacing: 4*s) {
                    Capsule().fill(Color(rgb: 0x6A727F)).frame(width: 5*s, height: 1.5*s)
                    RoundedRectangle(cornerRadius: 1.2*s)
                        .fill(LinearGradient(colors: [Color(rgb: 0x616875), Color(rgb: 0x3E444F)],
                                             startPoint: .top, endPoint: .bottom))
                        .frame(width: 7.8*s, height: 28*s)
                    Circle().fill(Color(rgb: 0x7F8894)).frame(width: 2.5*s, height: 2.5*s)
                }
                .frame(width: 11*s, height: 45*s)
                .background(Color(rgb: 0x21262E), in: RoundedRectangle(cornerRadius: 2*s))
            }
            VStack(spacing: 3*s) {
                ForEach(0..<3) { _ in
                    Circle().fill(Color(rgb: 0xB1B6BF)).frame(width: 2.2*s, height: 2.2*s)
                }
                Spacer()
                Circle().stroke(Color(rgb: 0xAEAFB6), lineWidth: 1*s).frame(width: 4*s, height: 4*s)
                Capsule().fill(Color(rgb: 0x191B21)).frame(width: 6*s, height: 2.4*s)
            }
            .frame(width: 10*s, height: 38*s)
        }
        .frame(width: 71*s, height: 54*s)
        .background(LinearGradient(colors: [Color(rgb: 0x888E98), Color(rgb: 0x555B66), Color(rgb: 0x30333B)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing),
                    in: RoundedRectangle(cornerRadius: 5*s))
    }
}
