import { build } from 'vite'
import { extname } from 'node:path'
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'

// Create a file:// preview for desktop users. The normal hosted build keeps
// samples, the PDF renderer and its worker lazy-loaded.
const output = await build({
  mode: 'portable',
  base: './',
  build: {
    write: false,
    copyPublicDir: false,
    assetsInlineLimit: 10_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 5000,
    rolldownOptions: { output: { codeSplitting: false } },
  },
})
const files = output.output
const entry = files.find((f) => f.type === 'chunk' && f.isEntry)
const css = files.find((f) => f.fileName.endsWith('.css'))
if (!entry || !css || files.some((f) => f !== entry && f !== css && f.fileName !== 'index.html')) {
  throw Error('Non-inline output found: ' + files.map((f) => f.fileName).join(', '))
}
const types = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.glb': 'model/gltf-binary',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
const assets = {}
for (const file of ['/brand.png', ...readdirSync('public/samples').map((x) => '/samples/' + x)]) {
  const mime = types[extname(file)]
  if (!mime) throw Error('Missing media type: ' + file)
  assets[file] = 'data:' + mime + ';base64,' + readFileSync('public' + file, 'base64')
}
const notices = readFileSync('public/third-party-notices.txt', 'utf8').replaceAll('<', '&lt;')
const html = [
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
  '<meta name="theme-color" content="#f5f5f7"><title>TailPool</title>',
  '<link rel="icon" href="' + assets['/brand.png'] + '">',
  '<style>' + css.source + '</style></head><body><div id="root"></div>',
  '<template id="third-party-notices">' + notices + '</template>',
  '<script type="application/json" id="embedded-assets">' + JSON.stringify(assets) + '</script>',
  '<script type="module">' + entry.code.replace(/<\/script/gi, '<\\/script') + '</script>',
  '</body></html>',
].join('\n')
mkdirSync('portable', { recursive: true })
writeFileSync('portable/TailPool.html', html)
console.log('Created portable/TailPool.html')
