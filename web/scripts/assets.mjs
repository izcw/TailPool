import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Serve optional PDF resources and third-party notices from this device, without a CDN.
const pdf = 'node_modules/pdfjs-dist'
for (const name of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(join(pdf, name), join('public/pdf', name), { recursive: true })
}
// Include the editor and its transitive runtime modules, even when Vite
// splits them into a chunk that is only fetched for Markdown documents.
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const packages = Object.entries(lock.packages)
  .filter(([path, entry]) => path && !entry.dev && !entry.optional && !entry.devOptional)
  .map(([path]) => path.slice('node_modules/'.length))
packages.push('tailwindcss')
const licenses = packages.map((name) => {
  const path = join('node_modules', name)
  const { version } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
  const license = readdirSync(path).find((file) => /^licen[sc]e(?:\.(md|txt))?$/i.test(file))
  if (!license) throw Error('Missing license for ' + name)
  return [name + ' ' + version, readFileSync(join(path, license), 'utf8')].join('\n\n')
})
const mit = readFileSync('node_modules/three/LICENSE', 'utf8')
licenses.push(
  readFileSync('licenses/libarchive.txt', 'utf8'),
  'Liquid Glass UI · bilalgursen/liquid-glass 64e8148\n' + readFileSync('licenses/liquid-glass.txt', 'utf8'),
  'Draco 3D Data Compression (decoder) · Copyright The Draco Authors, Apache License 2.0\n' +
    readFileSync(join(pdf, 'LICENSE'), 'utf8'),
  'meshoptimizer (MeshoptDecoder) · Copyright (C) 2016-2024, by Arseny Kapoulkine (arseny.kapoulkine@gmail.com)\nMIT License\n' +
    mit.slice(mit.indexOf('Permission is hereby')),
)
mkdirSync('public', { recursive: true })
writeFileSync('public/third-party-notices.txt', licenses.join('\n\n----\n\n'))
