import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { root, out, version as product, go, compile, sha, notices, manual } from './release.mjs'
const version = product + '.0'
const resourceArgs = [
  'simply',
  '--icon',
  '../web/public/icon.png',
  '--arch',
  'amd64,arm64',
  '--manifest',
  'gui',
  '--product-name',
  'TailPool',
  '--original-filename',
  'TailPool.exe',
  '--file-description',
  'TailPool for Windows',
  '--file-version',
  version,
  '--product-version',
  version,
]
mkdirSync(out, { recursive: true })
if (process.env.PF_WINRES) {
  execFileSync(process.env.PF_WINRES, resourceArgs, { cwd: root, stdio: 'inherit' })
} else {
  go(['run', 'github.com/tc-hib/go-winres@v0.3.3', ...resourceArgs], { stdio: 'inherit' })
}
const sums = []
for (const [GOARCH, label] of [
  ['amd64', 'x64'],
  ['arm64', 'ARM64'],
]) {
  const base = 'TailPool-Windows-' + label
  const dir = join(out, base)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'TailPool.exe')
  const executable = compile('windows', GOARCH, file)
  const digest = sha(executable)
  const files = {
    'TailPool.exe': executable,
    'START-HERE.txt': manual,
    'THIRD-PARTY-NOTICES.txt': notices,
    'SHA256.txt': strToU8(digest + '  TailPool.exe\r\n'),
  }
  const tree = Object.fromEntries(Object.entries(files).map(([entry, value]) => [base + '/' + entry, value]))
  const zip = zipSync(tree, { level: 6, mtime: new Date(2026, 11, 29) })
  writeFileSync(join(out, base + '.zip'), zip)
  sums.push(sha(zip) + '  ' + base + '.zip', digest + '  ' + base + '/TailPool.exe')
  console.log(base + '.zip', zip.length, 'bytes')
}
writeFileSync(join(out, 'SHA256SUMS.txt'), sums.join('\r\n') + '\r\n')
