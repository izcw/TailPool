import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { strToU8 } from 'fflate'

export const root = resolve('../service')
export const out = join(root, 'release')
export const version =
  process.env.TAILPOOL_VERSION ?? JSON.parse(readFileSync('package.json', 'utf8')).version
export const go = (args, options = {}) =>
  execFileSync('go', args, { cwd: root, encoding: 'utf8', ...options })
export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const text = (...p) => readFileSync(join(...p), 'utf8')
const licenses = [
  text(root, 'ui', 'third-party-notices.txt'),
  'Go',
  text(go(['env', 'GOROOT']).trim(), 'LICENSE'),
]
const sources = {
  'github.com/gen2brain/avif': ['LICENSE', 'lib/LICENSE.aom', 'lib/LICENSE.libavif'],
  'github.com/gen2brain/vpx': ['COPYING', 'COPYING.libvpx', 'COPYING.webpkit', 'PATENTS'],
  'github.com/tetratelabs/wazero': ['LICENSE', 'NOTICE'],
}
const mods = ['windows', 'darwin', 'linux']
  .map((GOOS) =>
    go(
      [
        'list',
        '-deps',
        '-buildvcs=false',
        '-tags=nodynamic',
        '-f',
        '{{if .Module}}{{if not .Module.Main}}{{.Module.Path}}|{{.Module.Version}}|{{.Module.Dir}}{{end}}{{end}}',
        '.',
      ],
      { env: { ...process.env, GOOS, GOARCH: 'amd64', CGO_ENABLED: '0' } },
    ),
  )
  .join('\n')
for (const value of [...new Set(mods.split('\n').filter(Boolean))].sort()) {
  const [name, release, path] = value.split('|')
  licenses.push(name + ' ' + release)
  for (const file of sources[name] || ['LICENSE']) licenses.push(text(path, file))
}
for (const file of ['dav1d', 'libyuv']) licenses.push(file, text(root, 'third-party', file + '.txt'))
export const notices = strToU8(licenses.join('\n\n'))
export const guide = text(root, 'START-HERE.txt').replace(/^TailPool [0-9.]+/, 'TailPool ' + version)
export const manual = strToU8('\ufeff' + guide.replace(/\r?\n/g, '\r\n'))
mkdirSync(out, { recursive: true })
export function compile(GOOS, GOARCH, file) {
  const flags = '-s -w -X main.releaseVersion=' + version + (GOOS === 'windows' ? ' -H=windowsgui' : '')
  go(['build', '-tags=nodynamic', '-trimpath', '-buildvcs=false', '-ldflags=' + flags, '-o', file, '.'], {
    env: { ...process.env, GOOS, GOARCH, CGO_ENABLED: '0' },
    stdio: 'inherit',
  })
  return readFileSync(file)
}
