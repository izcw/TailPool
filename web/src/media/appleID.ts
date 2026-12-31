import type { MediaSource } from './pairs.ts'

const text = (data: Uint8Array) => String.fromCharCode(...data)
const uuid = (data: Uint8Array) => {
  const value = text(data.subarray(0, 36))
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value) ? value.toLowerCase() : ''
}
const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.length)

// Apple MakerNote tag 0x0011 contains the still's content identifier. Do
// not interpret arbitrary UUIDs (e.g. camera IDs or XMP document IDs) as pairs.
function makerNote(bytes: Uint8Array) {
  const dv = view(bytes)
  for (
    let start = bytes.indexOf(65);
    start >= 0 && start + 16 < bytes.length;
    start = bytes.indexOf(65, start + 1)
  ) {
    if (bytes[start + 1] !== 112 || text(bytes.subarray(start, start + 10)) !== 'Apple iOS\0') continue
    const endian = dv.getUint16(start + 12)
    if (endian !== 0x4d4d && endian !== 0x4949) continue
    const le = endian === 0x4949
    const count = Math.min(512, dv.getUint16(start + 14, le))
    for (let i = 0; i < count; i++) {
      const offset = start + 16 + 12 * i
      if (offset + 12 > bytes.length) break
      if (dv.getUint16(offset, le) !== 0x11 || dv.getUint16(offset + 2, le) !== 2) continue
      const n = dv.getUint32(offset + 4, le)
      if (n !== 36 && n !== 37) continue
      const pos = start + dv.getUint32(offset + 8, le)
      const id = uuid(bytes.subarray(pos, pos + n))
      if (id) return id
    }
  }
  return ''
}

export async function applePhotoID(image: MediaSource) {
  const span = 256 * 1024
  const id = makerNote(new Uint8Array(await image.slice(0, span).arrayBuffer()))
  if (id || image.size <= span) return id
  // HEIF containers can keep Exif near the end of the file.
  return makerNote(new Uint8Array(await image.slice(image.size - span, image.size).arrayBuffer()))
}

type Boxes = (data: Uint8Array) => Iterable<{ name: string; data: Uint8Array }>

// QuickTime metadata uses a 1-based key index in ilst. Locate the paired
// identifier by key rather than assuming an order or scanning video frames.
function metaID(data: Uint8Array, boxes: Boxes) {
  const children = [...boxes(data)]
  const keys = children.find((c) => c.name === 'keys')?.data
  const values = children.find((c) => c.name === 'ilst')?.data
  if (!keys || !values || keys.length < 8) return ''
  let index = 0
  for (const key of boxes(keys.subarray(8))) {
    index++
    if (
      key.name !== 'mdta' ||
      key.data.length > 128 ||
      text(key.data) !== 'com.apple.quicktime.content.identifier'
    )
      continue
    for (const item of boxes(values)) {
      const i = [...item.name].reduce((n, c) => n * 256 + c.charCodeAt(0), 0)
      if (i !== index) continue
      for (const value of boxes(item.data)) if (value.name === 'data') return uuid(value.data.subarray(8))
    }
  }
  return ''
}

export function movieID(moov: Uint8Array, boxes: Boxes) {
  try {
    for (const box of boxes(moov)) {
      const entries = box.name === 'udta' ? boxes(box.data) : [box]
      for (const entry of entries) {
        if (entry.name !== 'meta') continue
        const skip =
          entry.data[0] === 0 && entry.data[1] === 0 && entry.data[2] === 0 && entry.data[3] === 0 ? 4 : 0
        const id = metaID(entry.data.subarray(skip), boxes)
        if (id) return id
      }
    }
  } catch {
    /* Invalid optional tags need not prevent normal file uploads. */
  }
  return ''
}
