import { bytesView, MiB, readStream, type ReadSource, type Bytes } from './source'

export type Listing = { name: string; size: number; folder: boolean; encrypted?: boolean }
type Entry = Listing & { offset: number; method: number; compressed: number; crc: number }
export type Zip = Awaited<ReturnType<typeof zipDirectory>>

const table = Uint32Array.from({ length: 256 }, (_, v) => {
  for (let i = 0; i < 8; i++) v = v & 1 ? (v >>> 1) ^ 0xedb88320 : v >>> 1
  return v
})
function checksum(bytes: Bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255]
  return (crc ^ 0xffffffff) >>> 0
}

function nameOf(bytes: Bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030').decode(bytes)
  }
}
export async function inflate(bytes: Bytes, expected: number, signal: AbortSignal) {
  let ds: DecompressionStream | undefined
  try {
    ds = new DecompressionStream('deflate-raw')
  } catch {
    /* Older WebKit */
  }
  if (ds) return readStream(new Blob([bytes]).stream().pipeThrough(ds), expected, signal)
  const { inflateSync } = await import('fflate')
  signal.throwIfAborted()
  return inflateSync(bytes, { out: new Uint8Array(expected + 1) }) as Bytes
}

// Read only the central directory. Entries remain inert names until a
// recognised document reader requests a particular bounded member.
export async function zipDirectory(file: ReadSource, signal: AbortSignal) {
  const start = Math.max(0, file.size - 65557)
  const tail = await file.read(start, file.size - start, signal)
  const end = bytesView(tail)
  let pos = tail.length - 22
  while (
    pos >= 0 &&
    (end.getUint32(pos, true) !== 0x06054b50 || pos + 22 + end.getUint16(pos + 20, true) !== tail.length)
  )
    pos--
  if (pos < 0 || end.getUint32(pos + 4, true) !== 0) throw Error('Invalid ZIP')
  let count = end.getUint16(pos + 10, true),
    length = end.getUint32(pos + 12, true),
    offset = end.getUint32(pos + 16, true)
  if (count === 65535 || length === 0xffffffff || offset === 0xffffffff) {
    const loc = bytesView(await file.read(start + pos - 20, 20, signal))
    if (loc.getUint32(0, true) !== 0x07064b50) throw Error('ZIP64')
    const record = bytesView(await file.read(Number(loc.getBigUint64(8, true)), 56, signal))
    if (record.getUint32(0, true) !== 0x06064b50 || record.getBigUint64(16, true) !== 0n) throw Error('ZIP64')
    count = Number(record.getBigUint64(32, true))
    length = Number(record.getBigUint64(40, true))
    offset = Number(record.getBigUint64(48, true))
  }
  if (count > 25000 || length > 4 * MiB || offset + length > start + pos) throw Error('Directory limit')
  const bytes = await file.read(offset, length, signal)
  const dir = bytesView(bytes)
  const entries: Entry[] = []
  const index = new Map<string, Entry>()
  let expanded = 0
  for (let i = 0, p = 0; i < count; i++) {
    if (dir.getUint32(p, true) !== 0x02014b50) throw Error('Corrupt directory')
    const n = dir.getUint16(p + 28, true),
      extra = dir.getUint16(p + 30, true),
      comment = dir.getUint16(p + 32, true)
    const next = p + 46 + n + extra + comment
    if (n > 8192 || next > length) throw Error('Invalid entry')
    let size = dir.getUint32(p + 24, true),
      compressed = dir.getUint32(p + 20, true),
      at = dir.getUint32(p + 42, true)
    if (size === 0xffffffff || compressed === 0xffffffff || at === 0xffffffff) {
      for (let a = p + 46 + n; a + 4 <= p + 46 + n + extra;) {
        const id = dir.getUint16(a, true),
          len = dir.getUint16(a + 2, true)
        if (id === 1) {
          const ext = bytesView(bytes.subarray(a + 4, a + 4 + len))
          let j = 0
          const field = (v: number) => (v === 0xffffffff ? Number(ext.getBigUint64(j++ * 8, true)) : v)
          size = field(size)
          compressed = field(compressed)
          at = field(at)
          break
        }
        a += len + 4
      }
    }
    if (![at, size, compressed].every(Number.isSafeInteger) || at + compressed > offset)
      throw Error('Invalid bounds')
    const name = nameOf(bytes.subarray(p + 46, p + 46 + n)).replaceAll('\\', '/')
    const entry: Entry = {
      name,
      size,
      offset: at,
      compressed,
      folder: name.endsWith('/'),
      encrypted: !!(dir.getUint16(p + 8, true) & 1),
      method: dir.getUint16(p + 10, true),
      crc: dir.getUint32(p + 16, true),
    }
    entries.push(entry)
    if (!index.has(name)) index.set(name, entry)
    expanded += size
    p = next
  }
  async function read(name: string, limit: number, signal: AbortSignal) {
    const entry = index.get(name)
    if (
      !entry ||
      entry.encrypted ||
      entry.folder ||
      entry.size > limit ||
      entry.compressed > limit + 65536 ||
      (entry.method !== 0 && entry.method !== 8)
    )
      throw Error('Member unavailable')
    const header = bytesView(await file.read(entry.offset, 30, signal))
    if (
      header.getUint32(0, true) !== 0x04034b50 ||
      header.getUint16(8, true) !== entry.method ||
      header.getUint16(6, true) & 1
    )
      throw Error('Header')
    const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true)
    if (start + entry.compressed > offset) throw Error('Invalid data')
    let data = await file.read(start, entry.compressed, signal)
    if (entry.method === 8) data = await inflate(data, entry.size, signal)
    if (data.length !== entry.size || checksum(data) !== entry.crc) throw Error('Damaged member')
    return data
  }
  return {
    entries,
    expanded,
    has: (name: string) => index.has(name),
    lookup: (name: string) => index.get(name),
    read,
  }
}
