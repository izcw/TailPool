import { ext } from './model'
import { box, maxClip, maxCover } from './livePhotoPair'
import { latin, MiB } from './preview/source'
import { zipDirectory } from './preview/zip'

// Offline imports use Blob slices. The service handles its own files, including
// HEIF conversion and the frame fallback for unsupported video codecs.
const maxBundle = maxCover + maxClip + 2 * MiB
const covers: Record<string, string> = {
  jpg: 'jpeg',
  jpeg: 'jpeg',
  jpe: 'jpeg',
  png: 'png',
  heic: 'heic',
  heif: 'heif',
  hif: 'heif',
  avif: 'avif',
}

function fileReader(file: Blob) {
  return async (start: number, length: number, signal: AbortSignal) => {
    signal.throwIfAborted()
    if (start < 0 || length < 0 || start + length > file.size || length > maxClip + MiB)
      throw Error('Invalid range')
    const bytes = new Uint8Array(await file.slice(start, start + length).arrayBuffer())
    signal.throwIfAborted()
    return bytes
  }
}

async function packaged(file: Blob, video: boolean, signal: AbortSignal) {
  if (file.size > maxBundle) return
  const zip = await zipDirectory({ size: file.size, read: fileReader(file) }, signal)
  if (zip.entries.length > 64) return
  const files = zip.entries.filter(
    (entry) =>
      !entry.folder &&
      !entry.encrypted &&
      !/[\\:\0]/.test(entry.name) &&
      !entry.name.startsWith('__MACOSX/') &&
      entry.name.split('/').every((part) => part && !part.startsWith('.')),
  )
  const photos = files.filter((e) => Object.hasOwn(covers, ext(e.name)))
  if (photos.length !== 1) return
  const matches = video ? files.filter((e) => /\.(mov|mp4|m4v)$/i.test(e.name)) : photos
  if (matches.length !== 1 || !matches[0].size) return
  const name = matches[0].name
  const data = await zip.read(name, video ? maxClip : maxCover, signal)
  if (video && latin(data, 4, 8) !== 'ftyp') return
  return new Blob([data], { type: video ? 'video/mp4' : 'image/' + covers[ext(name)] })
}

// Motion photos can store an MP4 inside a top-level HEIF/AVIF mpvd box
// or after a JPEG. A plain photo only needs a small header/trailer probe.
async function embedded(file: Blob, signal: AbortSignal) {
  const read = fileReader(file)
  const clip = async (start: number, end = file.size) => {
    if (start < 2 || end - start < 12 || end - start > maxClip) return
    const sig = await read(start, 12, signal)
    if (latin(sig, 4, 8) !== 'ftyp') return
    return file.slice(start, end, 'video/mp4')
  }
  const first = await read(0, 8, signal)
  if (latin(first, 4, 8) === 'ftyp') {
    let p = 0
    for (let i = 0; i < 128 && p + 8 <= file.size; i++) {
      const left = file.size - p
      const entry = box(await read(p, Math.min(16, left), signal), left)
      if (entry.name === 'mpvd') return clip(p + entry.header, p + entry.size)
      p += entry.size
    }
    return
  }
  if (first[0] !== 0xff || first[1] !== 0xd8) return
  const tail = await read(file.size - 2, 2, signal)
  if (tail[0] === 0xff && tail[1] === 0xd9) return
  const bytes = await read(0, Math.min(file.size, 96 * 1024), signal)
  const head = latin(bytes, 0, bytes.length).split('\xff\xda', 1)[0]
  const tag = head.match(/<[^<>]{0,768}Item:Semantic\s*=\s*["']MotionPhoto["'][^<>]{0,768}>/)?.[0] || ''
  const n = Number(
    head.match(/(?:G?Camera):MicroVideoOffset\s*=\s*["'](\d{1,10})["']/)?.[1] ||
      tag.match(/Item:Length\s*=\s*["'](\d{1,10})["']/)?.[1],
  )
  if (n) {
    const result = await clip(file.size - n)
    if (result) return result
  }
  // Older exports can have no XMP, and Samsung adds a short SEF footer.
  if (file.size > maxBundle) return
  const step = 256 * 1024
  const last = Math.min(file.size, maxCover + 24)
  for (let p = Math.max(0, file.size - maxClip - MiB); p < last; p += step) {
    const block = await read(p, Math.min(step + 24, last - p), signal)
    for (let i = block.indexOf(0x66, 6); i !== -1; i = block.indexOf(0x66, i + 1)) {
      if (block[i + 1] !== 0x74 || block[i + 2] !== 0x79 || block[i + 3] !== 0x70) continue
      if (
        (block[i - 6] !== 0xff || block[i - 5] !== 0xd9) &&
        (i < 20 || latin(block, i - 20, i - 4) !== 'MotionPhoto_Data')
      )
        continue
      const start = p + i - 4
      let movie = false,
        data = false,
        pos = start
      for (let j = 0; j < 256 && pos + 8 <= file.size; j++) {
        const left = file.size - pos
        const header = await read(pos, Math.min(16, left), signal)
        // Keep later movie fragments and exclude the camera's SEF footer.
        if (movie && data && !/^(mdat|moof|mfra|sidx|styp|free|skip|wide)$/.test(latin(header, 4, 8))) break
        const entry = box(header, left)
        pos += entry.size
        if (pos - start > maxClip) return
        movie ||= entry.name === 'moov'
        data ||= entry.name === 'mdat'
      }
      if (movie && data) return clip(start, pos)
      return
    }
  }
}

export async function photoPart(file: Blob, part: 'cover' | 'motion', signal: AbortSignal) {
  if (file.size < 16) return
  const prefix = await fileReader(file)(0, 4, signal)
  if (latin(prefix, 0, 4) === 'PK\x03\x04') return packaged(file, part === 'motion', signal)
  if (part === 'cover')
    return prefix[0] === 255 && prefix[1] === 216 ? file.slice(0, file.size, 'image/jpeg') : undefined
  return embedded(file, signal)
}
