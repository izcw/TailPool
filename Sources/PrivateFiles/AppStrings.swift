import SwiftUI

/// App chrome only. User content, file names and server addresses never enter the lookup.
struct AppStrings: Sendable {
    let language: AppLanguage

    func callAsFunction(_ source: String) -> String {
        guard language != .simplified, let pair = Self.translations[source] else { return source }
        return language == .english ? pair.english : pair.traditional
    }

    func confirmation(_ action: String, _ name: String) -> String {
        switch language {
        case .english: return "\(self(action)) “\(name)”?"
        case .traditional: return "\(self(action))「\(name)」？"
        default: return "\(action)“\(name)”？"
        }
    }

    func selection(_ count: Int) -> String {
        if language == .english { return "\(count) Selected" }
        return language == .traditional ? "已選取 \(count) 項" : "已选 \(count) 项"
    }

    func empty(_ title: String) -> String {
        if language == .english { return "No " + self(title) }
        return (language == .traditional ? "尚無" : "暂无") + self(title)
    }

    private static let translations: [String: (traditional: String, english: String)] = [
        "跟随系统": ("跟隨系統", "System"),
        "浅色": ("淺色", "Light"),
        "深色": ("深色", "Dark"),
        "外观主题": ("外觀主題", "Appearance"),
        "语言": ("語言", "Language"),
        "下载位置": ("下載位置", "Download Location"),
        "下载路径": ("下載路徑", "Download Path"),
        "按服务器分文件夹": ("依伺服器分資料夾", "Group by Server"),
        "文件夹名称": ("資料夾名稱", "Folder Name"),
        "新建子文件夹": ("新增子資料夾", "New Subfolder"),
        "使用此文件夹": ("使用此資料夾", "Use This Folder"),
        "在“文件”中选择": ("在「檔案」中選取", "Choose in Files"),
        "文件夹名称无效": ("資料夾名稱無效", "Invalid folder name"),
        "无法访问该文件夹，请重新选择。": ("無法存取此資料夾，請重新選取。", "This folder is unavailable. Choose another folder."),
        "存储失败": ("儲存失敗", "Couldn’t Save File"),
        "请检查下载位置和写入权限。": ("請檢查下載位置與寫入權限。", "Check your download location and write permissions."),
        "好": ("好", "OK"),
        "本地演示": ("本機示範", "Local Demo"),
        "下载与存储": ("下載與儲存", "Downloads & Storage"),
        "通用": ("一般", "General"),
        "设置": ("設定", "Settings"),
        "服务器": ("伺服器", "Servers"),
        "收藏": ("收藏", "Favorites"),
        "传输": ("傳輸", "Transfers"),
        "设备离线": ("裝置離線", "Device Offline"),
        "项目已移除": ("項目已移除", "Item Removed"),
        "取消旗标": ("取消旗標", "Unflag"),
        "旗标": ("旗標", "Flag"),
        "编辑": ("編輯", "Edit"),
        "删除": ("刪除", "Delete"),
        "更多": ("更多", "More"),
        "更多操作": ("更多操作", "More Actions"),
        "请不要在地址中填写账号或密码。": ("請勿在位址中填寫帳號或密碼。", "Don’t include credentials in the address."),
        "请只填写服务器地址，添加后再选择共享文件夹。": ("請只填寫伺服器位址，加入後再選取共享資料夾。", "Enter just the server address. You can choose a share later."),
        "请填写 IP 地址或主机名，例如 100.86.12.30。": ("請填寫 IP 位址或主機名稱，例如 100.86.12.30。", "Enter an IP address or host name, such as 100.86.12.30."),
        "此预览使用 SMB 默认端口 445。": ("此預覽使用 SMB 預設連接埠 445。", "This preview uses SMB port 445."),
        "请检查 IPv4 地址，每一段应为 0 到 255。": ("請檢查 IPv4 位址，每段應為 0 到 255。", "Each part of the IPv4 address must be between 0 and 255."),
        "此地址已在服务器列表中。": ("此位址已在伺服器列表中。", "This address is already saved."),
        "添加服务器": ("加入伺服器", "Add Server"),
        "取消": ("取消", "Cancel"),
        "添加": ("加入", "Add"),
        "设备类型": ("裝置類型", "Device Type"),
        "名称（可选）": ("名稱（選填）", "Name (Optional)"),
        "IP 地址或主机名": ("IP 位址或主機名稱", "IP Address or Host Name"),
        "发现设备": ("探索裝置", "Discover Devices"),
        "刷新设备": ("重新整理裝置", "Refresh Devices"),
        "未发现新设备": ("未發現新裝置", "No new devices found"),
        "此文件夹为空": ("此資料夾是空的", "Empty folder"),
        "没有匹配的项目": ("沒有符合的項目", "No matching items"),
        "完成": ("完成", "Done"),
        "列表视图": ("列表顯示", "List View"),
        "网格视图": ("格狀顯示", "Grid View"),
        "搜索": ("搜尋", "Search"),
        "此文件夹中的所有项目也将删除。": ("此資料夾中的所有項目也將刪除。", "All items in this folder will also be deleted."),
        "选择项目": ("選取項目", "Select Items"),
        "排序": ("排序", "Sort"),
        "默认排序": ("預設排序", "Default"),
        "名称升序": ("名稱遞增", "Name (A–Z)"),
        "名称降序": ("名稱遞減", "Name (Z–A)"),
        "最近修改": ("最近修改", "Last Modified"),
        "取消收藏": ("取消收藏", "Unfavorite"),
        "显示选项与排序": ("顯示選項與排序", "View and Sort"),
        "已选": ("已選取", "Selected"),
        "未选": ("未選取", "Not selected"),
        "全不选": ("取消全選", "Deselect All"),
        "全选": ("全選", "Select All"),
        "下载": ("下載", "Download"),
        "最近访问": ("最近瀏覽", "Recents"),
        "移除记录": ("移除記錄", "Remove"),
        "清空": ("清除", "Clear"),
        "仅移除本机记录，原文件会保留。": ("僅移除本機記錄，原始檔案會保留。", "Only local records will be cleared. Your files will be kept."),
        "PDF 文稿": ("PDF 文件", "PDF Document"),
        "纯文本文稿": ("純文字文件", "Plain Text"),
        "图像": ("影像", "Image"),
        "视频": ("影片", "Video"),
        "音频": ("音訊", "Audio"),
        "ZIP 压缩文件": ("ZIP 壓縮檔", "ZIP Archive"),
        "Windows 应用程序": ("Windows 應用程式", "Windows App"),
        "磁盘映像": ("磁碟映像檔", "Disk Image"),
        "文件": ("檔案", "File"),
        "已加旗标": ("已加旗標", "Flagged"),
        "只读": ("唯讀", "Read Only"),
        "已收藏": ("已收藏", "In Favorites"),
        "已加入传输": ("已加入傳輸", "Queued"),
        "已保存": ("已儲存", "Saved"),
        "清除搜索": ("清除搜尋", "Clear Search"),
        "查看": ("檢視", "View"),
        "重命名": ("重新命名", "Rename"),
        "分享文本": ("分享文字", "Share Text"),
        "分享 SMB 路径": ("分享 SMB 路徑", "Share SMB Path"),
        "分享": ("分享", "Share"),
        "关闭": ("關閉", "Close"),
        "名称": ("名稱", "Name"),
        "正文": ("內文", "Contents"),
        "保存": ("儲存", "Save"),
        "此项目已移除。": ("此項目已移除。", "This item was removed."),
        "此共享文件夹为只读。": ("此共享資料夾為唯讀。", "This share is read-only."),
        "无法修改此项目。": ("無法修改此項目。", "This item can’t be modified."),
        "请输入名称。": ("請輸入名稱。", "Enter a name."),
        "名称不能以句点结尾。": ("名稱不能以句點結尾。", "The name can’t end in a period."),
        "名称过长，请缩短至 255 个字符以内。": ("名稱過長，請縮短至 255 個字元以內。", "The name must be 255 characters or fewer."),
        "名称不能包含斜杠、冒号、引号、问号等特殊字符。": ("名稱不能含有斜線、冒號、引號或問號等特殊字元。", "Remove special characters such as slashes, colons, quotes and question marks."),
        "此文件夹中已有同名项目，请换一个名称。": ("此資料夾中已有同名項目，請更換名稱。", "An item with this name already exists. Choose another name."),
        "只能编辑纯文本文件。": ("只能編輯純文字檔案。", "Only plain text can be edited."),
        "搜索服务器": ("搜尋伺服器", "Search Servers"),
        "没有已保存的服务器": ("沒有已儲存的伺服器", "No saved servers"),
        "没有匹配的服务器": ("沒有符合的伺服器", "No matching servers"),
        "移除": ("移除", "Remove"),
        "仅移除本机连接和关联记录，电脑上的文件会保留。": ("僅移除本機連線和相關記錄，電腦上的檔案會保留。", "Only the saved connection and local records will be removed. Remote files will be kept."),
        "打开": ("打開", "Open"),
        "编辑名称": ("編輯名稱", "Edit Name"),
        "移到首位": ("移到最前面", "Move to Top"),
        "移除服务器": ("移除伺服器", "Remove Server"),
        "切换到列表": ("切換至列表", "Switch to List"),
        "切换到卡片": ("切換至卡片", "Switch to Cards"),
        "在线": ("在線", "Online"),
        "离线": ("離線", "Offline"),
    ]
}

private struct AppStringsKey: EnvironmentKey {
    static let defaultValue = AppStrings(language: .simplified)
}

extension EnvironmentValues {
    var strings: AppStrings {
        get { self[AppStringsKey.self] }
        set { self[AppStringsKey.self] = newValue }
    }
}
