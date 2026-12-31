import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { coverExtension, inspectClip, pairPhoto } from '../src/livePhotoPair.ts'

const still = readFileSync('public/samples/lake.jpg')
const clip = readFileSync('public/samples/waves.mp4')
const controller = new AbortController()
const name = 'IMG_2305.livp'

test('iPhone still and separately exported video form one lossless package', async () => {
  // A converted JPEG can carry a HEIC filename. Use the actual media type.
  const photo = new File([still], 'IMG_2305.HEIC')
  const video = new File([clip], 'IMG_2310.MOV')
  assert.equal(await coverExtension(photo), 'jpg')
  assert.equal(await inspectClip(video, controller.signal), 6)
  const result = await pairPhoto(photo, video, name, controller.signal)
  assert.equal(result.name, name)
  const files = unzipSync(new Uint8Array(await result.arrayBuffer()))
  assert.deepEqual(Object.keys(files), ['IMG.jpg', 'IMG.mov'])
  assert.deepEqual(Buffer.from(files['IMG.jpg']), still)
  assert.deepEqual(Buffer.from(files['IMG.mov']), clip)
})

test('a video must contain a valid short video track before packaging', async () => {
  const photo = new Blob([still])
  const packageClip = (data: Buffer) =>
    pairPhoto(photo, new File([data], 'clip.mov'), name, controller.signal)
  const longer = Buffer.from(clip)
  const offset = longer.indexOf('mdhd') + 4
  assert.equal(longer[offset], 0)
  const scale = longer.readUInt32BE(offset + 12)
  longer.writeUInt32BE(scale * 8, offset + 16)
  assert.equal(await inspectClip(new Blob([longer]), controller.signal), 8)
  longer.writeUInt32BE(scale * 8 + 1, offset + 16)
  await assert.rejects(packageClip(longer), /duration/)
  await assert.rejects(packageClip(still), /video/)
  await assert.rejects(packageClip(clip.subarray(0, 100)), /video/)
  const audio = Buffer.from(clip)
  audio.write('soun', audio.indexOf('vide'), 'ascii')
  await assert.rejects(packageClip(audio), /video/)
  await assert.rejects(
    pairPhoto(new Blob([clip]), new File([clip], 'clip.mp4'), name, controller.signal),
    /photo/,
  )
})

test('recognize HEIC and AVIF brands and stop if the sheet closes', async () => {
  const ftyp = (brands: string) =>
    new Blob([new Uint8Array([0, 0, 0, 20]), 'ftypmif1', new Uint8Array(4), brands])
  assert.equal(await coverExtension(ftyp('heic')), 'heic')
  assert.equal(await coverExtension(ftyp('avif')), 'avif')
  const ctrl = new AbortController()
  ctrl.abort()
  await assert.rejects(pairPhoto(new Blob([still]), new File([clip], 'IMG.MOV'), name, ctrl.signal), {
    name: 'AbortError',
  })
})

import { planPhotos } from '../src/livePhotoPair.ts'
function taggedStill(id: string) {
  const apple = Buffer.alloc(69)
  apple.write('Apple iOS\0', 0, 'ascii')
  apple.write('MM', 12, 'ascii')
  apple.writeUInt16BE(1, 14)
  apple.writeUInt16BE(17, 16)
  apple.writeUInt16BE(2, 18)
  apple.writeUInt32BE(37, 20)
  apple.writeUInt32BE(32, 24)
  apple.write(id, 32)
  return Buffer.concat([still.subarray(0, 8), apple, still.subarray(8)])
}
function taggedMovie(id: string) {
  function box(name: string, ...parts: Buffer[]) {
    const chunk = Buffer.concat([Buffer.alloc(8), ...parts])
    chunk.writeUInt32BE(chunk.length)
    chunk.write(name, 4, 'ascii')
    return chunk
  }
  const keys = box(
    'keys',
    Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]),
    box('mdta', Buffer.from('com.apple.quicktime.content.identifier')),
  )
  const values = box('ilst', box('\0\0\0\x01', box('data', Buffer.alloc(8), Buffer.from(id))))
  const meta = box('meta', keys, values)
  const movie = Buffer.from(clip)
  const pos = movie.indexOf('moov') - 4
  const end = pos + movie.readUInt32BE(pos)
  movie.writeUInt32BE(end - pos + meta.length, pos)
  return Buffer.concat([movie.subarray(0, end), meta, movie.subarray(end)])
}

test('a unique Apple content ID pairs different original names without confusing a different Live Photo', async () => {
  const a = 'E2928201-1907-11EF-8C1A-0242AC120002'
  const b = 'A2222222-1907-11EF-8C1A-0242AC120001'
  const photo = new File([taggedStill(a)], '旅行.HEIC')
  const wrong = new File([taggedMovie(b)], '旅行.MOV')
  const right = new File([taggedMovie(a.toLowerCase())], 'Export-1.MOV')
  const signal = new AbortController().signal
  let result = await planPhotos([wrong, photo], signal)
  assert.deepEqual(
    result.map((f) => f.name),
    ['旅行.MOV', '旅行.HEIC'],
  )
  result = await planPhotos([photo, wrong, right], signal)
  assert.deepEqual(
    result.map((f) => f.name),
    ['旅行.livp', '旅行.MOV'],
  )
  assert.equal(result[0].movie, right)
  const duplicate = new File([taggedMovie(a)], 'Export-2.MOV')
  assert.equal((await planPhotos([photo, right, duplicate], signal)).length, 3)
})

test('ordinary selection keeps unrelated files, pairs clear MOV sidecars and respects the system picker', async () => {
  const signal = new AbortController().signal
  const photo = new File([still], '夏天.JPG')
  const movie = new File([clip], '夏天.mov')
  const mp4 = new File([clip], '夏天.mp4')
  const jpeg = new File([still], '夏天.JPEG')
  const broken = new File([still], '夏天.MOV')
  const bundled = new File([still], '夏天.LIVP')
  const result = await planPhotos([movie, bundled, photo], signal)
  assert.deepEqual(
    result.map((f) => f.name),
    ['夏天.LIVP', '夏天 (2).livp'],
  )
  assert.equal(result[1].movie, movie)
  for (const files of [
    [photo, mp4],
    [photo, broken],
    [photo],
    [movie],
    [photo, jpeg, movie],
    [photo, broken, movie],
  ]) {
    assert.deepEqual(
      (await planPhotos(files, signal)).map((f) => f.name),
      files.map((f) => f.name),
    )
  }
  const mismatched = new File([clip], 'other.mov')
  const system = await planPhotos([photo, jpeg], signal, new Map([[photo, mismatched]]))
  assert.equal(system[0].movie, mismatched)
  assert.equal(system.length, 2)
  const ctrl = new AbortController()
  ctrl.abort()
  await assert.rejects(planPhotos([photo, movie], ctrl.signal), { name: 'AbortError' })
})
