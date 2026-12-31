import test from 'node:test'
import assert from 'node:assert/strict'
import { acquirePhoto, canCachePhoto, clearPhotos, forgetPhoto } from '../src/photoCache.ts'

const key = (v: number, prefix = '/api/') => prefix + 'file?share=test&path=album%2F1.jpg&v=' + v + '&size=10'
const image = () => new Response(new Blob(['some bytes'], { type: 'image/jpeg' }))
test('only versioned images from this library are eligible for the viewer cache', () => {
  for (const raw of [key(1), key(1, '/api/library/local/'), key(1, '/api/library/peer/')]) {
    assert.ok(canCachePhoto(raw, 10))
    assert.ok(!canCachePhoto(raw, 128 << 20))
    assert.ok(canCachePhoto(raw + '&preview=1', 128 << 20))
    for (const flag of ['thumb', 'download']) assert.ok(!canCachePhoto(raw + '&' + flag + '=1', 10))
  }
  for (const raw of [
    key(0),
    key(1, 'https://other.test/api/'),
    key(1, '/api/manage/'),
    '/api/clip-file?id=3&v=5',
    '/api/file?path=pic&v=9',
    key(123).replace('&v=', '&old='),
  ]) {
    assert.ok(!canCachePhoto(raw, 10))
  }
})

test('the viewer coalesces in-flight opens, isolates new versions and keeps visible URLs valid', async (t) => {
  t.after(clearPhotos)
  const fetches = t.mock.method(globalThis, 'fetch', async () => image())
  const revoked = t.mock.method(URL, 'revokeObjectURL')
  const first = acquirePhoto(key(1))
  const second = acquirePhoto(key(1))
  first.release()
  const src = await second.result
  assert.match(src, /^blob:/)
  assert.equal(await first.result, src)
  assert.equal(fetches.mock.callCount(), 1)
  second.release()
  const again = acquirePhoto(key(1))
  assert.equal(again.address, src)
  assert.equal(fetches.mock.callCount(), 1)
  forgetPhoto(key(1))
  const different = acquirePhoto(key(2))
  assert.notEqual(await different.result, src)
  assert.equal(revoked.mock.callCount(), 0)
  again.release()
  again.release()
  assert.equal(revoked.mock.callCount(), 1)
  different.release()
  clearPhotos()
  assert.equal(revoked.mock.callCount(), 2)
})

test('last use wins at 24 pictures and idle entries expire in 15 minutes', async (t) => {
  t.after(clearPhotos)
  const fetches = t.mock.method(globalThis, 'fetch', async () => image())
  const revoked = t.mock.method(URL, 'revokeObjectURL')
  const clock = t.mock.method(Date, 'now', () => 123456789)
  async function visit(version: number) {
    const lease = acquirePhoto(key(version))
    const src = await lease.result
    lease.release()
    return src
  }
  const first = await visit(1)
  const second = await visit(2)
  for (let i = 3; i <= 24; i++) await visit(i)
  assert.equal(revoked.mock.callCount(), 0)
  assert.equal(await visit(1), first)
  await visit(25)
  assert.equal(revoked.mock.calls[0].arguments[0], second)
  assert.equal(fetches.mock.callCount(), 25)
  clock.mock.mockImplementation(() => 123456789 + 15 * 60 * 1000)
  assert.notEqual(await visit(1), first)
  assert.equal(revoked.mock.callCount(), 25)
})

test('combined image size is bounded and failed loads are retried', async (t) => {
  t.after(clearPhotos)
  let n = 0
  const fetches = t.mock.method(globalThis, 'fetch', async () => {
    if (!n++) return new Response('oops', { status: 500 })
    // Stub a 50 MiB blob size without actually allocating several buffers.
    const large = await image().blob()
    Object.defineProperty(large, 'size', { value: 50 << 20 })
    return { status: 200, headers: new Headers({ 'Content-Type': 'image/jpeg' }), blob: async () => large }
  })
  t.mock.method(URL, 'createObjectURL', () => 'blob:cached-' + n)
  const revoked = t.mock.method(URL, 'revokeObjectURL', () => {})
  const failed = acquirePhoto(key(123))
  assert.equal(await failed.result, key(123))
  failed.release()
  const first = acquirePhoto(key(123))
  const firstURL = await first.result
  assert.equal(firstURL, 'blob:cached-2')
  first.release()
  const next = acquirePhoto(key(124))
  await next.result
  assert.equal(revoked.mock.calls[0].arguments[0], firstURL)
  assert.equal(fetches.mock.callCount(), 3)
  next.release()
})

test('leaving a skipped photo aborts it without poisoning the next open', async (t) => {
  t.after(clearPhotos)
  let signal: AbortSignal
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    signal = init.signal!
    return image()
  })
  const first = acquirePhoto(key(7))
  first.release()
  assert.equal(signal!.aborted, true)
  assert.equal(await first.result, key(7))
  const next = acquirePhoto(key(7))
  assert.match(await next.result, /^blob:/)
  next.release()
})
