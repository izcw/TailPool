import type { CSSProperties } from 'react'
// Use just the format name on the tinted sheet, including at list size.
const types = new Map<string, string>()
function group(extensions: string, ink: string) {
  for (const extension of extensions.split(' ')) types.set(extension, ink)
}
group('txt text', '#258edc')
group('md mdx markdown rst', '#7755ca')
group('html htm xhtml', '#ee612e')
group('css sass scss less', '#4472d9')
group('js mjs cjs jsx', '#d99b0e')
group('ts mts tsx vue svelte', '#3279ba')
group('json jsonc jsonl xml yaml yml toml plist', '#149b85')
group('py rb php go java c cc cpp cs h rs swift kt dart', '#495cc9')
group('sh bash zsh cmd bat ps1', '#526574')
group('log ini env conf cfg properties', '#7a879b')
group('pdf', '#ea4147')
group('doc docx docm pages odt rtf wps', '#336cd5')
group('epub mobi azw3 cbz cbr', '#a56a36')
group('xlsx xlsm xls numbers ods et', '#12a163')
group('csv tsv', '#0c9784')
group('ppt pptx odp key dps', '#e66928')
group('zip 7z tar gz rar bz2 xz zst tgz cab lz4 lzh', '#eb8c18')
group('blend blend1', '#eb7620')
group('glb gltf', '#0ba092')
group('obj stl ply fbx dae usdz usd 3ds c4d step stp 3mf', '#6356cb')
group('ai eps svg dxf dwg', '#dd8b18')
group('psd psb xcf kra', '#3472b5')
group('fig sketch xd afdesign', '#a751c6')
group(
  'raw cr2 cr3 dng arw nef raf bmp jpg jpeg jpe heif heic hif livp live livephoto tiff tif gif png avif webp',
  '#18a29d',
)
group('ase icc aco cube', '#d15c96')
group('mp3 m4a aac flac opus wav ogg aiff wma aif mid', '#e24280')
group('mov mp4 avi mkv m4v mpg mpeg webm 3gp wmv flv', '#8b5bc6')
group('vtt srt ass lrc', '#896fbb')
group('prproj aep drp', '#8844c7')
group('exe msi app pkg deb rpm apk ipa appx msix', '#586c87')
group('dmg iso img vhdx vmdk', '#617480')
group('ttf otf woff woff2 ttc', '#9c537d')
group('sql db sqlite sqlite3 mdb', '#437b9c')
group('eml msg mbox', '#2f92d4')
group('ics', '#e34b45')
group('pbix tableau', '#db9528')
group('url webloc', '#3d81de')
group('tex latex', '#40616b')

export const fileColor = (suffix: string) => types.get(suffix) ?? '#778599'

export function FileIcon({ suffix }: { suffix: string }) {
  const ink = fileColor(suffix)
  const label = /^[a-z0-9+]{1,8}$/.test(suffix) ? suffix.toUpperCase() : 'FILE'
  return (
    <span className="paper" data-format={label} style={{ '--doc': ink } as CSSProperties} aria-hidden="true">
      <span className="page-paper" />
      <b style={label.length > 3 ? { fontSize: `${78 / label.length}cqw` } : undefined}>{label}</b>
    </span>
  )
}
