<p align="center">
  <img src="web/public/icon.png" alt="TailPool 蓝色文件夹图标" width="96">
</p>

<h1 align="center">TailPool</h1>

<p align="center">
  用 Tailscale 连接自己的电脑，在手机或浏览器里管理文件。
</p>
<p align="center">
  <a href="https://github.com/izcw/TailPool/releases/latest">下载最新版</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="service/START-HERE.txt">完整使用教程</a>
</p>

TailPool 让 Windows、macOS 和 Linux 电脑直接提供文件。比如，你可以在路上用 iPhone 查阅家里电脑上的 PDF，也可以用手机把一份文件从台式机传到笔记本。两台电脑之间直接传输，手机只负责选择文件和查看进度。

每台提供文件的电脑运行一个程序。手机用浏览器访问，无需另外部署中心服务器，也不需要在路由器上开放公网端口。

![桌面端的共享文件夹、设备侧栏和资源监控](docs/images/desktop.png)

| 选择设备 | 长按操作文件 | 浏览照片和视频 |
| :---: | :---: | :---: |
| ![手机上的多设备首页](docs/images/devices.png) | ![长按文件后打开操作菜单](docs/images/menu.png) | ![查看照片和视频缩略图](docs/images/photos.png) |

<sub>截图来自 v0.5.10 的示例文件库，设备名称、地址和内容均为演示数据。</sub>

## 下载和安装

在 **[最新发布页](https://github.com/izcw/TailPool/releases/latest)** 的 Assets 列表中，按**存放文件的电脑**选择压缩包。文件名中的 `<版本>` 对应标签去掉开头的 `v`。

| 平台 | 文件名后缀 | 启动方式 |
| --- | --- | --- |
| Windows 10 / 11 | `Windows-x64.zip`（Intel / AMD）或 `Windows-ARM64.zip` | 解压到固定目录，双击 `TailPool.exe` |
| macOS 13 及以上 | `macOS-Universal.zip`（Apple 芯片和 Intel 通用） | 解压，将 `TailPool.app` 移入「应用程序」后打开 |
| Linux | `Linux-x64.tar.gz` 或 `Linux-ARM64.tar.gz` | 解压，在程序目录运行 `./TailPool` |
| 手机 | 无需下载桌面包 | 在浏览器中打开电脑显示的共享地址 |

`TailPool-<版本>-All.zip` 包含全部五个桌面包，`TailPool-<版本>-SHA256SUMS.txt` 列出六个压缩包的校验值。

当前为个人测试版。Windows 程序未做 Authenticode 签名，macOS 应用未做 Developer ID 签名或公证。请从本仓库的 Releases 下载，核对校验值并保留系统安全保护。

<details>
<summary>v0.5.10 历史版本直达下载</summary>

| 平台 | v0.5.10 下载 | 启动方式 |
| --- | --- | --- |
| Windows 10 / 11 | [x64（Intel / AMD）](https://github.com/izcw/TailPool/releases/download/v0.5.10/TailPool-0.5.10-Windows-x64.zip) · [ARM64](https://github.com/izcw/TailPool/releases/download/v0.5.10/TailPool-0.5.10-Windows-ARM64.zip) | 解压到固定目录，双击 `TailPool.exe` |
| macOS 13 及以上 | [通用版（Apple 芯片 / Intel）](https://github.com/izcw/TailPool/releases/download/v0.5.10/TailPool-0.5.10-macOS-Universal.zip) | 解压，将 `TailPool.app` 移入「应用程序」后打开 |
| Linux | [x64](https://github.com/izcw/TailPool/releases/download/v0.5.10/TailPool-0.5.10-Linux-x64.tar.gz) · [ARM64](https://github.com/izcw/TailPool/releases/download/v0.5.10/TailPool-0.5.10-Linux-ARM64.tar.gz) | 解压，在程序目录运行 `./TailPool` |
| 手机 | 无需下载桌面包 | 在浏览器中打开电脑显示的共享地址 |

[全平台合集](https://github.com/izcw/TailPool/releases/download/v0.5.10/TailPool-0.5.10-All.zip) · [压缩包 SHA-256 校验值](https://github.com/izcw/TailPool/releases/download/v0.5.10/TailPool-0.5.10-SHA256SUMS.txt) · [版本说明](https://github.com/izcw/TailPool/releases/tag/v0.5.10)

</details>

<details>
<summary>如何校验下载文件</summary>

以下以 v0.5.10 为例。在下载目录按实际版本和架构替换文件名，将输出与同一发布页校验文件中对应的值比较。

```powershell
# Windows PowerShell
Get-FileHash .\TailPool-0.5.10-Windows-x64.zip -Algorithm SHA256
```

```sh
# macOS
shasum -a 256 TailPool-0.5.10-macOS-Universal.zip

# Linux
sha256sum TailPool-0.5.10-Linux-x64.tar.gz
```

压缩包内的 `SHA256.txt` 用于校验解压后的程序，数值与压缩包的校验值不同。

</details>

## 快速上手

### 1. 连接自己的设备

在电脑和手机上[安装 Tailscale](https://tailscale.com/download)，使用同一个个人账号登录并连接。启动 TailPool 后，电脑会打开本机管理页。TailPool 复用 Tailscale 的登录状态。若刚完成登录，打开「设置 → 本机 → 共享设置」，点击刷新。

> [!IMPORTANT]
> 仅在自己信任的设备间开启共享。开启后，同账号下网络策略允许的个人设备可以查看可选目录的名称，还可以选择已有目录或新建共享。请先确认这些设备都由你控制。带标签的节点和其他账号的设备不受支持。

### 2. 共享第一个文件夹

在电脑上进入本机，点击「＋ → 新建共享文件夹」直接打开系统文件夹选择器。建议先选择一个测试目录，点击「共享此文件夹」，再到「共享设置」打开「开始共享」。

| 权限 | 允许的操作 |
| --- | --- |
| 只读 | 浏览、预览、下载。选择已有文件夹时默认使用此权限 |
| 可上传 | 在只读基础上，可新建文件和文件夹、上传、接收传输，不覆盖同名文件 |
| 读写 | 还可以编辑支持的文本、移动和删除项目。「新建并共享」默认使用此权限 |

在本机「设置 → 权限与活动记录」可按设备限制为只读、可上传或禁止访问。默认跟随共享，设备规则只会收紧权限。受限设备无法浏览盘符、新建或编辑共享、访问剪贴板或发起跨设备转发。操作记录仅保存在本机，最多 200 条。缩略图磁盘缓存和自动检查 GitHub Releases 需手动开启。

共享目录可能包含隐藏文件。请勿共享存放密码、私钥或启动脚本的目录。可以随时在电脑上调整权限或解除共享，解除共享会保留原文件。

### 3. 在手机上打开

1. 确认手机上的 Tailscale 已连接，用相机扫描共享设置中的二维码，或在浏览器输入完整的共享地址，形如 `http://100.x.x.x:8787/`。
2. 左滑设备可使用快捷操作，长按可打开菜单，继续拖动可排序。点设备名称进入共享文件夹。轻点文件预览，长按打开操作菜单。需要批量操作时，点右上角「… → 选择」。
3. 在 iPhone 上，可用 Safari 的「分享 → 添加到主屏幕」保存入口。建议选择一台经常在线的电脑作为入口。

电脑上以 `127.0.0.1` 开头的管理地址仅供本机使用，可能包含管理密钥，请勿转发。二维码只包含共享网址，扫码的设备仍须通过 Tailscale 身份和网络策略检查。

### 4. 从手机添加目录或传文件

- **新建共享**　电脑已开启共享时，即使还没有共享文件夹，也可从手机进入设备一级目录，点「… → 新建共享文件夹」。选磁盘和路径，点「共享此文件夹」，或点「新建文件夹 → 新建并共享」。
- **编辑共享**　长按共享文件夹选择「编辑共享文件夹」，或在列表中左滑点「编辑」。修改共享名称不会改变磁盘路径或已有链接。手机可调低共享权限，提升权限请在共享电脑的「共享设置」中操作。
- **手机上传**　进入允许上传的文件夹，点「… → 上传文件」。设备一级目录只管理共享入口。
- **跨电脑传输**　在两台电脑上分别运行 TailPool 并开启共享。在设备首页点「＋」添加对方，长按或右键源文件，点「传输」，选择目标设备和可写目录。源文件会保留。
- **文件夹与队列**　支持选择目录的浏览器可上传整个文件夹。也可在电脑上拖入目录，或向其他设备传输子文件夹。目标已有同名文件夹时停止，不合并。上传进度条可打开队列，暂停在当前分段或小文件完成后生效。浏览器选择目录时可能跳过空目录。
- **断点续传**　两端均使用 0.6.0 或更高版本时，超过 8 MiB 的普通文件按 8 MiB 分段校验，单文件上限 16 GiB。断线后自动重试。接收服务重启后，在 24 小时内用原浏览器、原目录重选同一文件，或重新发起同一笔跨电脑文件传输。双方会重新校验已写入部分。取消、撤销权限或清除浏览器存储后，需要重新上传。实况照片与视频的合并上传仍按整份处理。刷新网页不保留等待中的任务。
- **快速剪贴板**　两端打开同一台电脑的「快速剪贴板」，粘贴文字、链接或添加附件，手动点发送。记录保留在服务电脑内存中，1 小时后自动清除，停止共享或退出时也会清空。

## 浏览和编辑

目录会记住单独设置的视图和排序。前台每 6 秒检查目录变化，超过 256 项时只检查目录本身的变动。外部程序直接修改文件后，必要时点刷新。电脑上选中文件后，可按空格预览、F2 原位重命名，回车确认，Esc 取消。默认选中文件名主体，修改扩展名需要再次确认。点到其他文件时只结束本次重命名。多选时可统一加前缀。资源监控保留最近一分钟的采样记录，切换目录或菜单后仍可查看。

- **文件管理**　支持网格与列表、搜索、收藏、最近使用和传输记录。电脑上拖动框选，手机上长按后继续移动可拖拽。切换页面后回到设备，可继续浏览上次的目录。
- **预览和编辑**　查看照片、音视频、PDF、部分 Office 文档、压缩包和自包含的 GLB 模型。在读写目录中编辑文本或 Markdown，按 Ctrl / ⌘ + S 保存。
- **实况照片**　通过普通上传提交包含动态资源的实况文件，例如 `.livp`，在大图底部点 LIVE 播放。若 Safari 只提供静态照片，服务端无法还原缺失的动态片段。
- **同机移动**　剪切后到目标目录粘贴。按 Esc 或点「取消剪切」可恢复原状态，2 分钟内未粘贴也会自动取消。

## 常见问题

**设备显示在线，为什么打不开文件夹？**

绿点只表示 Tailscale 在线。检查目标电脑是否休眠、TailPool 是否仍在运行、共享是否开启，以及 Tailscale 网络策略和系统防火墙是否允许目标 TCP 端口（默认 8787）。请使用共享设置显示的实际地址。

**怎样停止访问？**

关闭浏览器后服务仍在运行。在电脑「共享设置」关闭共享，或到「设置 → 本机」退出程序。移除设备快捷方式不会撤销网络访问权限。

**误删文件后如何找回？**

从电脑侧栏或手机底部菜单打开「回收站」，可按设备名、文件名或原路径筛选当前设备所有读写共享目录的已删除项目。远程访问时显示从共享文件夹开始的路径。两端使用 0.6.1 或更高版本时，点文件可直接预览，点文件夹可查看内容。点右侧恢复按钮确认还原，同名时可以换名恢复。文本文件右键或长按可查看「历史版本」，对比后回滚会先备份当前内容。电脑端可用 Ctrl/⌘ + Z 撤销本次会话最近一次删除、移动或重命名。也可从原父目录下的 `PF-TRASH` 手动找回。备份不会自动清空，请另行备份重要文件。

**没有桌面的 Linux 服务器怎么设置？**

在解压目录执行 `./TailPool --no-browser` 并保持进程运行。用 SSH 将终端提示的本机管理端口转发到自己电脑上的相同端口，再打开终端输出的完整管理网址。例如管理端口为 49152 时，运行 `ssh -N -L 49152:127.0.0.1:49152 user@server`。不要公开管理端口或管理网址。

**如何升级？**

从 0.4.x 或 0.5.x 升级时，先退出旧程序，解压新版到原位置，重新打开并刷新手机页面。若已启用登录自启动，请重新开关一次以更新路径。更早版本请先查看[升级说明](service/START-HERE.txt)。

## 从源码运行

当前发布版由 [Go 桌面服务](service/README.md) 和 [React 网页界面](web/README.md) 组成。建议使用 Node.js 24、Go 1.26 或更高版本。

```sh
git clone https://github.com/izcw/TailPool.git
cd TailPool/web
npm ci
npm run build:service
cd ../service
go run -tags nodynamic .
```

仅体验示例界面时，在 `web/` 下运行 `npm run dev`。示例数据与电脑的真实共享目录相互独立。

| 任务 | 命令 |
| --- | --- |
| 前端单元测试 | 在 `web/` 下运行 `npm test` |
| 版本回归测试 | 运行 `npm run test:iteration`，覆盖目录上传、跨设备传输、恢复和上传队列。 |
| 断点续传测试 | 构建网页资源后，在 `web/` 下运行 `npm run test:resume`。设置环境变量 `TAILPOOL_LARGE_TEST=1` 可额外验证浏览器 1 GiB 上传和 Go 测试中的 4 GiB 设备直传，需预留临时磁盘空间。 |
| Go 服务测试 | 构建网页资源后，在 `service/` 下运行 `go test -tags nodynamic ./...` |
| 构建全部桌面包 | 在装有 zip 和 GNU tar 的 Linux 上进入 `web/`，运行 `npm run build:desktop`。产物位于 `service/release/` |

更多细节见[使用教程](service/START-HERE.txt)、[服务架构与构建](service/README.md)和[网页开发说明](web/README.md)。仓库中的 SwiftUI 工程和 `iphone/` 为早期客户端开发资料，当前手机版使用浏览器访问，无需安装 Expo Go。

## 用标签发布新版本

有仓库写入权限的维护者可在要发布的提交上创建标签。以下以 `v0.5.11` 为例，请换成未使用的版本号。

```sh
git tag -a v0.5.11 -m "TailPool v0.5.11"
git push origin v0.5.11
```

[TailPool Release 工作流](https://github.com/izcw/TailPool/actions/workflows/release.yml) 接受 `v主版本.次版本.修订号` 格式的标签，例如 `v1.2.3`。普通分支推送和带有 `-beta`、`-rc` 后缀的标签不会发布。打包时自动使用标签中的版本号，无需提前改动 `package.json`。

工作流在 Linux 上构建并测试五个桌面包，生成合集和 SHA-256 校验文件。七个附件上传并核对通过后，草稿才会公开。上传中断时可以在 Actions 中重跑失败的任务，已公开的版本不会被覆盖。

要试打包，在工作流页面点击 **Run workflow** 并选择 `main`。手动运行使用 `web/package.json` 的版本号，产物可在运行页的 Artifacts 下载，保留 7 天，且不会创建标签或发布 Release。
