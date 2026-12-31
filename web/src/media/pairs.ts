// Inspect uploads with bounded reads. The offline preview and older peers
// also use the streaming packager when no server-side writer is available.
import { applePhotoID, movieID } from './appleID.ts'

export type MediaSource = {
  size: number
  slice: (start: number, end: number) => { arrayBuffer: () => Promise<ArrayBuffer> }
}
export type Resource = MediaSource & { name: string }

function check(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason || Error('cancelled')
}

export const maxCover = 48 * 1024 ** 2
export const maxClip = 64 * 1024 ** 2
export const maxSeconds = 8

function tag(bytes: Uint8Array, at: number) {
  return String.fromCharCode(...bytes.subarray(at, at + 4))
}

export function box(bytes: Uint8Array, remaining: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  let size = view.getUint32(0)
  const header = size === 1 ? 16 : 8
  if (size === 1) size = Number(view.getBigUint64(8))
  else if (!size) size = remaining
  if (size < header || size > remaining) throw Error('Invalid media box')
  return { name: tag(bytes, 4), size, header }
}

export function* boxes(parent: Uint8Array) {
  let pos = 0
  for (let i = 0; pos + 8 <= parent.length && i < 256; i++) {
    const b = box(parent.subarray(pos, pos + 16), parent.length - pos)
    yield { name: b.name, data: parent.subarray(pos + b.header, pos + b.size) }
    pos += b.size
  }
}

// Avoid a decoder dependency at upload time. A desktop unable to decode HEVC
// can still send the original MOV for playback on an iPhone.
function videoDuration(movie: Uint8Array) {
  for (const track of boxes(movie)) {
    if (track.name !== 'trak') continue
    for (const media of boxes(track.data)) {
      if (media.name !== 'mdia') continue
      let header: Uint8Array | undefined,
        video = false
      for (const child of boxes(media.data)) {
        if (child.name === 'hdlr') video = tag(child.data, 8) === 'vide'
        if (child.name === 'mdhd') header = child.data
      }
      if (!video || !header) continue
      const view = new DataView(header.buffer, header.byteOffset, header.length)
      const extended = header[0] === 1
      const timescale = view.getUint32(extended ? 20 : 12)
      const ticks = extended ? Number(view.getBigUint64(24)) : view.getUint32(16)
      if (timescale) return ticks / timescale
    }
  }
  return 0
}

async function details(file: MediaSource, signal: AbortSignal) {
  let id = ''
  if (file.size > maxClip) return
  let p = 0,
    seconds = 0,
    data = false
  for (let i = 0; i < 128 && p + 8 <= file.size; i++) {
    check(signal)
    const header = new Uint8Array(await file.slice(p, p + 16).arrayBuffer())
    const entry = box(header, file.size - p)
    if (!i && entry.name !== 'ftyp') return
    if (entry.name === 'moov' && entry.size <= 4 * 1024 ** 2) {
      const movie = await file.slice(p + entry.header, p + entry.size).arrayBuffer()
      const payload = new Uint8Array(movie)
      seconds = videoDuration(payload)
      id = movieID(payload, boxes)
    }
    if (entry.name === 'mdat' && entry.size > entry.header) data = true
    if (seconds && data) return { seconds, id }
    p += entry.size
  }
}

export async function inspectClip(file: MediaSource, signal: AbortSignal) {
  return (await details(file, signal))?.seconds ?? 0
}

// Photos can transcode an HEIC to JPEG without changing the suggested name.
export async function coverExtension(photo: MediaSource) {
  if (photo.size > maxCover) return ''
  const bytes = new Uint8Array(await photo.slice(0, 128).arrayBuffer())
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes[0] === 0x89 && tag(bytes, 1) === 'PNG\r') return 'png'
  if (tag(bytes, 4) !== 'ftyp') return ''
  const limit = Math.min(bytes.length, new DataView(bytes.buffer).getUint32(0))
  let heic = false
  for (let p = 8; p + 4 <= limit; p += 4) {
    if (p === 12) continue
    const brand = tag(bytes, p)
    if (/^avi[fs]$/.test(brand)) return 'avif'
    if (/^(?:hei[cxsm]|hev[cx]|mif1|msf1)$/.test(brand)) heic = true
  }
  return heic ? 'heic' : ''
}

// Store already compressed originals in bounded chunks. Avoid concatenating
// both complete resources and another ZIP-sized array in the phone's JS heap.
export async function writePair(
  photo: MediaSource,
  movie: Resource,
  emit: (data: Uint8Array) => void,
  signal: AbortSignal,
) {
  if (photo.size > maxCover || movie.size > maxClip) throw Error('Size limit')
  const extension = await coverExtension(photo)
  if (!extension) throw Error('photo')
  const seconds = await inspectClip(movie, signal).catch(() => 0)
  check(signal)
  if (!seconds) throw Error('video')
  if (seconds > maxSeconds) throw Error('duration')
  const { Zip, ZipPassThrough } = await import('fflate')
  const archive = new Zip((err, chunk) => {
    if (err) throw err
    emit(chunk)
  })
  const videoExt = /\.mp4$/i.test(movie.name) ? 'mp4' : /\.m4v$/i.test(movie.name) ? 'm4v' : 'mov'
  for (const [blob, suffix] of [
    [photo, extension],
    [movie, videoExt],
  ] as const) {
    const entry = new ZipPassThrough('IMG.' + suffix)
    archive.add(entry)
    const step = 512 * 1024
    for (let i = 0; i < blob.size; i += step) {
      const bytes = new Uint8Array(await blob.slice(i, i + step).arrayBuffer())
      check(signal)
      entry.push(bytes, i + step >= blob.size)
    }
  }
  archive.end()
}

export type PhotoPlan<F extends Resource> = { file: F; movie?: F; name: string }
const stem = (name: string) => name.replace(/\.[^.]+$/, '')
const normalized = (name: string) => name.normalize('NFC').toLowerCase()

// Explicit PhotoKit pairs are authoritative. For ordinary file input, prefer
// matching Apple IDs, then a unique still/MOV basename. Unmatched, ambiguous,
// malformed or unrelated items stay in the original upload queue.
export async function planPhotos<F extends Resource>(
  files: F[],
  signal: AbortSignal,
  paired: ReadonlyMap<F, F> = new Map(),
): Promise<PhotoPlan<F>[]> {
  check(signal)
  const standalone = files.filter((file) => !paired.has(file))
  const stills = standalone.filter((f) => /\.(?:jpe?g|heic|heif|hif|avif|png)$/i.test(f.name))
  const clips = standalone.filter((f) => /\.(?:mov|mp4|m4v)$/i.test(f.name))
  const pairs = new Map(paired)
  const used = new Set<F>()
  if (stills.length && clips.length) {
    const ids = new Map<F, string>()
    const valid = new Set<F>()
    for (const file of clips) {
      check(signal)
      const meta = await details(file, signal).catch(() => undefined)
      if (!meta || meta.seconds > maxSeconds) continue
      valid.add(file)
      if (meta.id) ids.set(file, meta.id)
    }
    if (valid.size) {
      for (const file of stills) {
        check(signal)
        if (!(await coverExtension(file).catch(() => ''))) continue
        valid.add(file)
        const id = await applePhotoID(file).catch(() => '')
        if (id) ids.set(file, id)
      }
      const key = (f: F) => normalized(stem(f.name))
      const unique = (items: F[], get: (file: F) => string | undefined) => {
        const map = new Map<string, F | null>()
        for (const item of items) {
          const value = get(item)
          if (value) map.set(value, map.has(value) ? null : item)
        }
        return map
      }
      const byID = (f: F) => ids.get(f)
      const photos = unique(stills, byID),
        videos = unique(clips, byID)
      for (const [id, file] of photos) {
        const clip = videos.get(id)
        if (file && clip) {
          pairs.set(file, clip)
          used.add(clip)
        }
      }
      const movies = unique(clips, key)
      for (const [name, file] of unique(stills, key)) {
        const clip = movies.get(name)
        if (!file || !clip || !valid.has(file) || !valid.has(clip) || pairs.has(file) || used.has(clip))
          continue
        if (!/\.mov$/i.test(clip.name) || ids.has(file) || ids.has(clip)) continue
        pairs.set(file, clip)
        used.add(clip)
      }
    }
  }
  check(signal)
  const reserved = new Set(files.map((file) => normalized(file.name)))
  return files
    .filter((file) => !used.has(file))
    .map((file) => {
      const movie = pairs.get(file)
      if (!movie) return { file, name: file.name }
      const base = stem(file.name) || 'Live Photo'
      let name = base + '.livp'
      for (let i = 2; reserved.has(normalized(name)); i++) name = base + ' (' + i + ').livp'
      reserved.add(normalized(name))
      return { file, movie, name }
    })
}
