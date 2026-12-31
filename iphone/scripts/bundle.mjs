import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const read = (path) => readFileSync(path, 'utf8')
const config = JSON.parse(read('app.json')).expo
const out = 'dist'
mkdirSync(out, { recursive: true })
if (!process.argv.includes('--notices-only')) {
  execFileSync(
    process.execPath,
    [
      'node_modules/expo/bin/cli',
      'export:embed',
      '--entry-file',
      'index.tsx',
      '--platform',
      'ios',
      '--bundle-output',
      'dist/iphone.js',
      '--dev',
      'false',
      '--minify',
      'true',
      '--max-workers',
      '2',
      '--sourcemap-output',
      'dist/iphone.map',
    ],
    {
      env: {
        ...process.env,
        EXPO_NO_DOTENV: '1',
        EXPO_NO_TELEMETRY: '1',
        EXPO_OFFLINE: '1',
        CI: '1',
        NODE_ENV: 'production',
      },
      stdio: 'inherit',
    },
  )
}
const sources = (map) => map.sources || map.sections.flatMap((section) => sources(section.map))
const paths = sources(JSON.parse(read('dist/iphone.map')))
const modules = new Set(
  paths.map((path) => path.match(/^\/(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean),
)
if (!modules.has('node_modules/expo-image-picker') || !paths.some((p) => p.endsWith('/media/pairs.ts')))
  throw Error('Missing photo picker')
const notices = ['PrivateFiles · iPhone\n']
for (const dir of [...modules].sort()) {
  const pkg = JSON.parse(read(join(dir, 'package.json')))
  const license = readdirSync(dir).find((f) => /^licen[cs]e([.-].*)?$/i.test(f))
  const path = license
    ? join(dir, license)
    : pkg.name.startsWith('@react-native/')
      ? 'node_modules/react-native/LICENSE'
      : null
  if (!path) throw Error('Missing license for ' + pkg.name)
  notices.push(pkg.name + ' ' + pkg.version + ' (' + pkg.license + ')\n' + read(path).trim())
}
writeFileSync('dist/notices.txt', notices.join('\n\n') + '\n')
const bundle = read('dist/iphone.js').replace(/^\/\/# sourceMappingURL=.*\n/m, '')
writeFileSync('dist/iphone.js', bundle)
const id = createHash('sha256').update(bundle).digest('hex')
writeFileSync(
  'dist/project.json',
  JSON.stringify({
    sdkVersion: config.sdkVersion,
    version: config.version,
    slug: config.slug,
    id: `${id.slice(0, 8)}-${id.slice(8, 12)}-4${id.slice(13, 16)}-8${id.slice(17, 20)}-${id.slice(20, 32)}`,
    createdAt: new Date().toISOString(),
  }),
)
console.log('Built ' + config.name + ' ' + config.version + ' for Expo Go, iOS SDK ' + config.sdkVersion)
