import type { FileItem } from '../model'
import { content, isFileRoute } from '../storage'

export const MiB = 1024 * 1024
export type Bytes = Uint8Array<ArrayBuffer>
export type ReadSource = {
  size: number
  read: (offset: number, count: number, signal: AbortSignal) => Promise<Bytes>
}

// Bounded, read-only access to the same file the user opened. A spreadsheet
// or ZIP directory need not download every embedded movie to list its entries.
export function fileSource(item: FileItem): ReadSource {
  const size = item.blob?.size ?? item.size ?? (item.text !== undefined ? new Blob([item.text]).size : -1)
  if (!Number.isSafeInteger(size) || size < 0 || item.folder) throw Error('Invalid size')
  let loaded: Blob | undefined = item.blob
  let tag = ''
  // Keep just one small range. Most ZIP directory reads hit the cached tail.
  let cached: { start: number; data: Bytes } | undefined
  return {
    size,
    async read(offset, count, signal) {
      signal.throwIfAborted()
      if (
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(count) ||
        offset < 0 ||
        count < 0 ||
        offset + count > size ||
        count > 48 * MiB
      )
        throw Error('Invalid range')
      if (!count) return new Uint8Array()
      if (!item.remote) {
        loaded ??= await content(item, signal)
        if (loaded.size !== size) throw Error('Changed')
        const data = await loaded.slice(offset, offset + count).arrayBuffer()
        signal.throwIfAborted()
        return new Uint8Array(data)
      }
      if (!isFileRoute(item.remote)) throw Error('Invalid source')
      if (cached && offset >= cached.start && offset + count <= cached.start + cached.data.length)
        return cached.data.subarray(offset - cached.start, offset + count - cached.start)
      const whole = size <= 64 * 1024 || count === size
      const start = whole ? 0 : offset,
        length = whole ? size : count
      const headers = new Headers()
      if (!whole) headers.set('Range', `bytes=${start}-${start + length - 1}`)
      if (tag) headers.set('If-Match', tag)
      const response = await fetch(item.remote, { signal, headers, redirect: 'error', cache: 'no-store' })
      const version = response.headers.get('etag')
      if (
        !response.ok ||
        (!whole &&
          (response.status !== 206 ||
            response.headers.get('content-range') !== `bytes ${start}-${start + length - 1}/${size}`)) ||
        (version && tag && version !== tag) ||
        (response.headers.has('content-length') && Number(response.headers.get('content-length')) !== length)
      ) {
        await response.body?.cancel()
        throw Error('Cannot read file range')
      }
      if (version) tag = version
      const data = await readStream(response.body, length, signal)
      if (data.length !== length) throw Error('Incomplete')
      if (data.length <= 2 * MiB) cached = { start, data }
      return data.subarray(offset - start, offset - start + count)
    },
  }
}

// Never trust an archive's expanded size or a remote Content-Length alone.
export async function readStream(
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
  signal: AbortSignal,
): Promise<Bytes> {
  if (!stream) throw Error('No body')
  const reader = stream.getReader()
  let used = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      signal.throwIfAborted()
      const result = await reader.read()
      if (result.done) break
      used += result.value.length
      if (used > limit) throw Error('Too large')
      chunks.push(result.value)
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  signal.throwIfAborted()
  const output = new Uint8Array(used)
  let at = 0
  for (const chunk of chunks) {
    output.set(chunk, at)
    at += chunk.length
  }
  return output
}

export function bytesView(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

export function latin(bytes: Uint8Array, start = 0, end = bytes.length) {
  return new TextDecoder('latin1').decode(bytes.subarray(start, end))
}
export function textValue(bytes: Uint8Array, partial = false, knownText = false) {
  const bom =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : ''
  if (!bom && bytes.includes(0)) return
  for (const encoding of bom ? [bom] : knownText ? ['utf-8', 'gb18030', 'windows-1252'] : ['utf-8']) {
    try {
      const value = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: partial })
      if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(value)) return
      return { value, encoding: encoding.toUpperCase() }
    } catch {
      /* Try the next legacy encoding only for recognised text types. */
    }
  }
}
