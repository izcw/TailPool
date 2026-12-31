import { build } from 'vite'
import { gzipSync } from 'node:zlib'
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The embedded shared server never serves mock devices or sample files.
const outDir = resolve('../service/ui')
await build({
  mode: 'service',
  build: { outDir, emptyOutDir: true, copyPublicDir: false },
  plugins: [
    {
      name: 'privatefiles-service',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => html.replace('/src/main.tsx', '/src/live/main.tsx'),
      },
    },
  ],
})
// Keep initial bundle compression off the first visitor's request path.
const packed = resolve(outDir, '.gzip/assets')
mkdirSync(packed, { recursive: true })
for (const name of readdirSync(resolve(outDir, 'assets'))) {
  if (!/^index-.*\.(js|css)$/.test(name)) continue
  const source = readFileSync(resolve(outDir, 'assets', name))
  writeFileSync(resolve(packed, name), gzipSync(source, { level: 9 }))
}
for (const name of [
  'brand.png',
  'icon.png',
  'touch.png',
  'manifest.webmanifest',
  'pdf',
  'third-party-notices.txt',
]) {
  cpSync('public/' + name, outDir + '/' + name, { recursive: true })
}
writeFileSync(outDir + '/.keep', '')
if (!readFileSync(outDir + '/index.html', 'utf8').includes('/assets/')) throw Error('Missing service UI')
