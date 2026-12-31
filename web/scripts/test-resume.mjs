// Uses the real embedded UI and temporary Go library. No production device
// or Tailscale connection is involved.
import { expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync, openSync, writeSync, closeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { btn, press } from './test-rendering.mjs'
import { withLibrary } from './test-library.mjs'

const dir = mkdtempSync(join(tmpdir(), 'tailpool-parts-'))
const part = 8 * 1024 * 1024
const bytes = Buffer.alloc(part * 3 + 37)
for (let n = 0; n < bytes.length; n += 4096) bytes.writeUInt32LE(n, n)
const sha = (b) => createHash('sha256').update(b).digest('hex')

async function upload(p, mobile, path) {
  await press(p, mobile ? '更多' : '新建')
  const chooser = p.waitForEvent('filechooser')
  const option = p.getByRole('menuitem', { name: '上传文件', exact: true })
  if (mobile) await option.tap()
  else await option.click()
  await (await chooser).setFiles(path)
}

async function verify(p, mobile, phone) {
  const name = mobile ? '手机重选.bin' : '电脑重试.bin'
  const path = join(dir, name)
  writeFileSync(path, bytes)
  const offsets = []
  let interrupted = false,
    share,
    session
  const joiner = Promise.withResolvers()
  await p.route('**/upload-part?**', async (route) => {
    const q = new URL(route.request().url()).searchParams
    if (q.get('name') !== name) return route.continue()
    share = q.get('share')
    session ??= q.get('id')
    expect(q.get('id')).toBe(session)
    if (q.get('step') === 'part') {
      const off = Number(q.get('offset'))
      offsets.push(off)
      if (off === part && !interrupted) {
        interrupted = true
        if (mobile) {
          await joiner.promise
          return route.abort('connectionreset').catch(() => {})
        }
        // Drop the reply after the receiver has already saved this piece.
        const result = await route.fetch()
        expect(result.status()).toBe(200)
        return route.abort('connectionreset')
      }
    }
    return route.continue()
  })
  const done = p.waitForResponse(
    (r) =>
      r.url().includes('/upload-part?') &&
      new URL(r.url()).searchParams.get('step') === 'commit' &&
      r.status() === 201,
    { timeout: 85000 },
  )
  await upload(p, mobile, path)
  if (mobile) {
    await expect.poll(() => interrupted, { timeout: 35000 }).toBe(true)
    // HTTP on a Tailscale IP may not expose Web Crypto.
    await p.addInitScript(() => Object.defineProperty(crypto, 'subtle', { value: undefined }))
    await p.reload()
    joiner.resolve()
    await btn(p, '会议纪要.txt').waitFor()
    await upload(p, mobile, path)
  }
  await done
  await expect(btn(p, name)).toBeVisible({ timeout: 14000 })
  expect(offsets).toEqual([0, part, part, 2 * part, 3 * part])
  const raw = new URL('/api/file', phone)
  raw.search = new URLSearchParams({ share, path: name, download: '1' })
  const result = await fetch(raw)
  expect(result.status).toBe(200)
  expect(sha(Buffer.from(await result.arrayBuffer()))).toBe(sha(bytes))
  console.log(
    'PASS',
    mobile ? 'WebKit reload and reselect' : 'Chromium lost acknowledgement',
    offsets,
    sha(bytes),
  )
}

// Keep both test generation and verification bounded for the optional 1 GiB run.
async function largeUpload(p, phone) {
  const name = '大文件 1 GiB.bin'
  const file = join(dir, name)
  const expected = createHash('sha256')
  const block = Buffer.alloc(part, 0x5a)
  const fd = openSync(file, 'wx')
  try {
    for (let i = 0; i <= 128; i++) {
      block.writeUInt32LE(i)
      const data = i === 128 ? block.subarray(0, 37) : block
      expect(writeSync(fd, data)).toBe(data.length)
      expected.update(data)
    }
  } finally {
    closeSync(fd)
  }
  const done = p.waitForResponse(
    (r) =>
      r.url().includes('/upload-part?') &&
      new URL(r.url()).searchParams.get('step') === 'commit' &&
      r.status() === 201,
    { timeout: 240000 },
  )
  await upload(p, false, file)
  const ack = await done
  const raw = new URL('/api/file', phone)
  const share = new URL(ack.url()).searchParams.get('share')
  raw.search = new URLSearchParams({ share, path: name, download: '1' })
  const response = await fetch(raw)
  expect(response.status).toBe(200)
  const actual = createHash('sha256')
  let size = 0
  for await (const data of response.body) {
    actual.update(data)
    size += data.length
  }
  expect(size).toBe(1024 ** 3 + 37)
  const sum = actual.digest('hex')
  expect(sum).toBe(expected.digest('hex'))
  console.log('PASS Chromium large file', size, sum)
}

try {
  await withLibrary(async ({ desk, page, phone }) => {
    await press(desk, '工作资料')
    if (process.env.TAILPOOL_LARGE_TEST === '1') await largeUpload(desk, phone)
    await verify(desk, false, phone)
    await page.locator('.device-cards .device-hit').filter({ hasText: 'Windows-PC' }).tap()
    await press(page, '工作资料')
    await verify(page, true, phone)
  })
} finally {
  rmSync(dir, { force: true, recursive: true })
}
