import SwiftUI
#if os(iOS)
import Foundation
#endif

enum SharedFolderKind: Hashable {
    case applications, movies, photos, documents, downloads
}

struct Entry: Identifiable, Hashable {
    let id: String
    var name: String
    let kind: String
    var detail: String
    var children: [Entry]
    let permission: String
    let shareKind: SharedFolderKind?
    var modified: String
    var text: String?

    init(_ id: String, _ name: String, _ kind: String, _ detail: String, _ children: [Entry] = [],
         permission: String = "", shareKind: SharedFolderKind? = nil,
         modified: String = "2026/12/01 09:00", text: String? = nil) {
        self.id = id
        self.name = name
        self.kind = kind
        self.detail = detail
        self.children = children
        self.permission = permission
        self.shareKind = shareKind
        self.modified = modified
        self.text = text
    }

    func scoped(_ serverID: String) -> Entry {
        Entry(serverID + "/" + id, name, kind, detail, children.map { $0.scoped(serverID) },
              permission: permission, shareKind: shareKind, modified: modified, text: text)
    }

    static func folder(_ id: String, _ name: String, _ children: [Entry],
                       permission: String = "", shareKind: SharedFolderKind? = nil) -> Entry {
        Entry(id, name, "folder", "\(children.count) 个项目", children, permission: permission,
              shareKind: shareKind, modified: children.map(\.modified).max() ?? "2026/12/01 09:00")
    }
}

struct Server: Identifiable, Codable, Hashable {
    let id: String
    var name: String
    let address: String
    let device: String
    let online: Bool
    var platform: String {
        switch device {
        case "mac": return "macOS"
        case "nas": return "NAS"
        default: return "Windows"
        }
    }

    var root: Entry {
        let software = Entry.folder("soft", "软件", [
            .folder("tools", "开发工具", [
                Entry("git", "Git-Setup.exe", "exe", "64 MB", modified: "2026/12/11 10:22"),
                Entry("dev", "开发环境.txt", "text", "1 KB", modified: "2026/12/11 10:26",
                      text: "开发环境检查清单\n\n1. 核对 Git 和编辑器版本。\n2. 确认项目依赖已安装。\n3. 运行测试并记录结果。")
            ]),
            .folder("images", "系统镜像", [
                Entry("iso", "Windows11.iso", "other", "6.8 GB", modified: "2026/11/21 18:07")
            ]),
            Entry("package", "Office.zip", "zip", "4.2 GB", modified: "2026/12/02 16:25"),
            Entry("install", "Setup.exe", "exe", "128 MB", modified: "2026/12/02 16:26"),
            Entry("doc", "安装指南.pdf", "pdf", "2.1 MB", modified: "2026/12/12 09:15"),
            Entry("note", "使用说明.txt", "text", "2 KB", modified: "2026/12/12 09:33",
                  text: "软件目录使用说明\n\n安装步骤请参阅《安装指南.pdf》。Git 安装包位于“开发工具”文件夹，系统镜像单独存放在“系统镜像”文件夹。")
        ], permission: "只读", shareKind: .applications)
        let work = Entry.folder("work", "工作资料", [
            .folder("projects", "项目", [
                .folder("reviews", "评审资料", [
                    Entry("review", "评审记录.txt", "text", "1 KB", modified: "2026/12/23 15:40",
                          text: "本轮评审\n\n已确认首页布局。下一轮重点检查深色模式和大字号下的文件名显示。")
                ]),
                Entry("plan", "项目计划.txt", "text", "1 KB", modified: "2026/12/24 10:20",
                      text: "项目计划\n\n周一核对需求，周三完成设计评审，周五汇总测试结果并更新项目报告。")
            ]),
            Entry("report", "项目报告.pdf", "pdf", "3.2 MB", modified: "2026/12/25 17:30"),
            Entry("notes", "会议纪要.txt", "text", "1 KB", modified: "2026/12/25 15:06",
                  text: "设计评审纪要\n\n首页保留卡片和列表两种布局。下次评审前，请整理新版设计稿，并在项目报告中补充测试结果。"),
            Entry("arch", "设计稿.zip", "zip", "86 MB", modified: "2026/12/22 11:36")
        ], permission: "可读写", shareKind: .documents)
        let photos = Entry.folder("photos", "照片", [
            Entry("lake", "湖畔.jpg", "image", "4.8 MB", modified: "2026/11/15 14:08"),
            Entry("hill", "日落.heic", "image", "2.6 MB", modified: "2026/11/15 17:21")
        ], permission: "可读写", shareKind: .photos)
        let movies = Entry.folder("movies", "电影", [
            Entry("sea", "海岸线.mp4", "video", "1.8 GB", modified: "2026/10/05 20:12"),
            Entry("city", "城市漫游.mov", "video", "785 MB", modified: "2026/11/02 19:45")
        ], permission: "只读", shareKind: .movies)
        let downloads = Entry.folder("down", "下载", [
            Entry("audio", "录音.m4a", "audio", "5 MB", modified: "2026/12/27 08:48"),
            Entry("zip", "Project.zip", "zip", "860 MB", modified: "2026/12/26 13:20")
        ], permission: "可读写", shareKind: .downloads)
        let shares = device == "mac" ? [work, photos, downloads] : [software, movies, photos, work, downloads]
        return Entry(id, name, "folder", address, shares.map { $0.scoped(id) },
                     modified: shares.map(\.modified).max() ?? "2026/12/01 09:00")
    }
}

let samples = [
    Server(id:"pc", name:"Windows-PC", address:"100.86.12.15", device:"pc", online:true),
    Server(id:"mac", name:"MacBook Pro", address:"100.92.16.20", device:"mac", online:true),
    Server(id:"nas", name:"Home NAS", address:"100.78.22.16", device:"nas", online:false),
    Server(id:"office", name:"Office-PC", address:"100.75.16.14", device:"pc", online:true),
    Server(id:"studio", name:"Studio-PC", address:"100.71.48.55", device:"pc", online:true)]

enum SavedServers {
    static func load() -> [Server] {
        #if os(iOS)
        if let data = UserDefaults.standard.data(forKey: "demoServers"),
           let saved = try? JSONDecoder().decode([Server].self, from: data) { return saved }
        #endif
        return Array(samples.prefix(3))
    }
    static func write(_ servers: [Server]) {
        #if os(iOS)
        if let data = try? JSONEncoder().encode(servers) {
            UserDefaults.standard.set(data, forKey: "demoServers")
        }
        #endif
    }
}
