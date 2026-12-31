// Cross-build signed-in-client helpers on a POSIX build host. The arm64
// Mach-O's Go linker signature is preserved byte for byte in the fat file.
// This does not sign the bundle with an Apple Developer ID or notarize it.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { compile, sha, notices, guide, version, out } from './release.mjs'

function universal(slices) {
  const align = (n) => Math.ceil(n / 16384) * 16384
  const hdr = Buffer.alloc(8 + slices.length * 20)
  hdr.writeUInt32BE(0xcafebabe, 0)
  hdr.writeUInt32BE(slices.length, 4)
  const chunks = [hdr]
  let end = hdr.length
  for (const [i, slice] of slices.entries()) {
    const off = align(end)
    if (slice.readUInt32LE(0) !== 0xfeedfacf) throw Error('Missing Mach-O')
    const fields = [slice.readUInt32LE(4), slice.readUInt32LE(8), off, slice.length, 14]
    fields.forEach((v, k) => hdr.writeUInt32BE(v, 8 + i * 20 + 4 * k))
    chunks.push(Buffer.alloc(off - end), slice)
    end = off + slice.length
  }
  return Buffer.concat(chunks)
}
function icon() {
  const png = readFileSync('public/icon.png')
  const tag = Buffer.alloc(16)
  tag.write('icns', 0)
  tag.writeUInt32BE(png.length + 16, 4)
  tag.write('ic09', 8)
  tag.writeUInt32BE(png.length + 8, 12)
  return Buffer.concat([tag, png])
}
const plist =
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>TailPool</string>
<key>CFBundleDisplayName</key><string>TailPool</string>
<key>CFBundleIdentifier</key><string>app.privatefiles.desktop</string>
<key>CFBundleVersion</key><string>` +
  version +
  `</string>
<key>CFBundleShortVersionString</key><string>` +
  version +
  `</string>
<key>CFBundleExecutable</key><string>TailPool</string>
<key>CFBundleIconFile</key><string>TailPool.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
<key>NSHighResolutionCapable</key><true/>
<key>NSDocumentsFolderUsageDescription</key><string>读取你选择的文件夹和桌面壁纸，保存请求下载的文件。</string>
<key>NSDownloadsFolderUsageDescription</key><string>读取选中的文件，或保存你请求下载的文件。</string>
<key>NSDesktopFolderUsageDescription</key><string>读取你选择的桌面文件夹和桌面壁纸。</string>
<key>NSRemovableVolumesUsageDescription</key><string>访问你选择的本地移动磁盘文件夹。</string>
<key>NSLocalNetworkUsageDescription</key><string>在你选择的设备之间通过 Tailscale 传输文件。</string>
<key>NSAppleEventsUsageDescription</key><string>打开文件夹选择器，并在启用设备壁纸时读取当前壁纸。</string>
</dict></plist>
`
const staging = mkdtempSync(join(out, '.build-'))
const sums = []
function publish(base, binary, mac) {
  const folder = join(staging, base)
  writeFileSync(join(folder, 'START-HERE.txt'), guide)
  writeFileSync(join(folder, 'THIRD-PARTY-NOTICES.txt'), notices)
  chmodSync(join(folder, binary), 0o755)
  writeFileSync(join(folder, 'SHA256.txt'), sha(readFileSync(join(folder, binary))) + '  ' + binary + '\n')
  const filename = base + (mac ? '.zip' : '.tar.gz')
  const archive = join(staging, filename)
  const cmd = mac ? 'zip' : 'tar'
  const args = mac ? ['-X', '-r', '-q', archive, base] : ['--owner=0', '--group=0', '-czf', archive, base]
  execFileSync(cmd, args, { cwd: staging, stdio: 'inherit' })
  const bytes = readFileSync(archive)
  writeFileSync(join(out, filename), bytes)
  sums.push(sha(bytes) + '  ' + filename)
  console.log(filename, bytes.length, 'bytes')
}
try {
  for (const [arch, label] of [
    ['amd64', 'x64'],
    ['arm64', 'ARM64'],
  ]) {
    const base = 'TailPool-Linux-' + label
    mkdirSync(join(staging, base))
    compile('linux', arch, join(staging, base, 'TailPool'))
    writeFileSync(join(staging, base, 'TailPool.png'), readFileSync('public/icon.png'))
    publish(base, 'TailPool', false)
  }
  const base = 'TailPool-macOS-Universal'
  const bundle = join(staging, base, 'TailPool.app', 'Contents')
  mkdirSync(join(bundle, 'MacOS'), { recursive: true })
  mkdirSync(join(bundle, 'Resources'))
  writeFileSync(join(bundle, 'Info.plist'), plist)
  writeFileSync(join(bundle, 'Resources', 'TailPool.icns'), icon())
  const slices = ['amd64', 'arm64'].map((arch) => compile('darwin', arch, join(staging, arch)))
  writeFileSync(join(bundle, 'MacOS', 'TailPool'), universal(slices))
  publish(base, 'TailPool.app/Contents/MacOS/TailPool', true)
  writeFileSync(join(out, 'SHA256SUMS-Unix.txt'), sums.join('\n') + '\n')
} finally {
  // Only the private staging directory returned by mkdtempSync is removed.
  rmSync(staging, { recursive: true, force: true })
}
