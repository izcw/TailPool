此目录仅保留 0.5.7 旧客户端的开发记录。0.5.8 起，普通网页上传和实况处理均由网页与服务端完成，无需构建或安装这个客户端。旧版网页桥接、服务和测试文件已归入 legacy。

# 从 iPhone 相册上传实况照片

PrivateFiles 的普通网页和 iPhone 入口共用文件界面。网页能直接接收完整的 .livp 等照片包。若 Safari 从相册只返回一张静态图，网页无法读取未提供的动态资源。iPhone 入口通过系统照片选择器取得用户选中的实况照片。

## 使用

1. 在电脑运行含 iPhone 资源的 PrivateFiles，开启共享，准备一个允许上传的文件夹。让 iPhone 和电脑用同一 Tailscale 个人账号连接。
2. 在 iPhone 的 Safari 里打开目标电脑的共享网址。进入「设置 → 实况照片」，从 App Store 安装一次兼容 SDK 58 的 [Expo Go](https://apps.apple.com/app/id982107779)。
3. 回到「实况照片」点「在 Expo Go 中打开」。只打开自己信任的电脑。若系统要求，允许本地网络访问。
4. 进入允许上传的共享文件夹，点「… → 上传文件 → 照片图库」。可以一次选普通照片、视频、实况照片。无需导出短片或手动配对。
5. 打开上传的实况照片，点底部 LIVE，或长按播放并松手停止。手机和电脑都能下载同一个 .livp 文件。

从 iCloud 下载原件需要网络。大文件上传时请保持 App 在前台。用「选取文件」可以上传其他类型的文件。使用「拍照或录像」能拍摄普通内容，保留实况请从照片图库选取。电脑浏览器和 Safari 仍可直接使用网页，不要求安装 Expo Go。

## 数据与权限

- [Expo ImagePicker](https://docs.expo.dev/versions/latest/sdk/imagepicker/) 以 `livePhotos` 类型读取照片及 `pairedVideoAsset`。它使用 Apple 的 [PHAssetResource](https://developer.apple.com/documentation/photos/phassetresource) 取得这一对原始资源。系统选择器的缓存副本和临时包在操作结束时清理。原相册不会被修改。
- `picker.ts` 使用和网页相同的 `web/src/media/pairs.ts` 分块封装照片与配套短片，保留两份文件的字节。实况封装的照片限 48 MiB，短片限 64 MiB、8 秒。能否直接播放取决于编码与系统支持。单独的静态照片无法生成原始实况。
- `session.ts` 限定目标为 Tailscale 的 100.64.0.0/10 IPv4 地址和用户当前选择的共享目录。网页通过消息取得文件名和进度，不会收到手机路径。由手机发送到该设备的上传接口，执行和普通上传相同的登录身份、共享权限、路径与重名检查。
- 电脑提供随版本打包的前端和 iOS 脚本。无需在电脑上运行 Expo 开发服务器或发布项目。iPhone 入口通过 Expo Go 运行，未提供独立签名的 IPA。

## 构建和测试

使用 Node.js 24，在项目根目录执行。请先安装 web 依赖，因为两个入口共用媒体代码。

```sh
cd web
npm ci
cd ../iphone
npm ci
npm run typecheck
npm test
npm run bundle
cd ../web
npm run build:service
npm run test:phone
```

`test:phone` 用真实 Go 文件服务、WebKit 和原生选择器的测试替身检查上传、字节一致性和回看。真机验收还需在 iPhone 上测试相册权限、iCloud 下载、选择实况与普通图片混合上传、取消上传、重名拒绝以及设备重连。单纯在 Safari 中打开网页不具备原生相册桥接能力。
