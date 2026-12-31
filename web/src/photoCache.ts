// Keep only recently viewed image bytes in this tab. Never cache a control
// response, clipboard attachment, unversioned URL or executable document.
const MiB = 1024 * 1024
const maxBytes = 96 * MiB
const maxCount = 24
const idle = 15 * 60 * 1000

type Entry = {
  users: number
  size: number
  address?: string
  last: number
  request: AbortController
  result: Promise<string>
}
const entries = new Map<string, Entry>()
let bytes = 0
let expiry: ReturnType<typeof setTimeout> | undefined

function discard(key: string, entry: Entry) {
  if (entries.get(key) === entry) {
    entries.delete(key)
    bytes -= entry.size
  }
  if (!entry.users) {
    if (entry.address) URL.revokeObjectURL(entry.address)
    else entry.request.abort()
  }
}

function trim() {
  const now = Date.now()
  let next = Infinity
  for (const [key, entry] of entries) {
    if (entry.users) continue
    const expires = entry.last + idle
    if (bytes > maxBytes || entries.size > maxCount || expires <= now) discard(key, entry)
    else next = Math.min(next, expires - now)
  }
  clearTimeout(expiry)
  expiry = Number.isFinite(next) ? setTimeout(trim, next) : undefined
}

export function clearPhotos() {
  clearTimeout(expiry)
  expiry = undefined
  for (const [key, entry] of entries) discard(key, entry)
}

export function forgetPhoto(url: string) {
  const entry = entries.get(url)
  if (entry) discard(url, entry)
}

export function canCachePhoto(url: string, size: number) {
  if (!/^\/api\/(?:library\/[^/?#]+\/)?file\?/.test(url)) return false
  const params = new URLSearchParams(url.slice(url.indexOf('?') + 1))
  return (
    !!params.get('share') &&
    !!params.get('path') &&
    /^[1-9]\d*$/.test(params.get('v') || '') &&
    !params.has('download') &&
    !params.has('thumb') &&
    (size <= 64 * MiB || params.get('preview') === '1')
  )
}

async function readPhoto(url: string, entry: Entry, headers?: Headers) {
  const signal = entry.request.signal
  const response = await fetch(url, {
    signal,
    headers,
    cache: 'no-store',
    redirect: 'error',
    mode: 'same-origin',
    priority: 'high',
  })
  if (
    response.status !== 200 ||
    !/^image\/(jpeg|png|gif|webp|avif|bmp|tiff|heic|heif|x-icon)(;|$)/i.test(
      response.headers.get('content-type') || '',
    ) ||
    Number(response.headers.get('content-length')) > 64 * MiB
  ) {
    await response.body?.cancel()
    return url
  }
  const blob = await response.blob()
  if (signal.aborted) return url
  if (!blob.size || blob.size > 64 * MiB) return url
  entry.address = URL.createObjectURL(blob)
  if (entries.get(url) === entry) {
    entry.size = blob.size
    bytes += blob.size
    trim()
  }
  return entry.address
}

// Share in-flight work. Never revoke a URL while an image is still using it.
export function acquirePhoto(url: string, headers?: Headers) {
  trim()
  let entry = entries.get(url)
  if (!entry) {
    const item: Entry = {
      users: 0,
      size: 0,
      last: Date.now(),
      request: new AbortController(),
      result: Promise.resolve(url),
    }
    entries.set(url, item)
    item.result = readPhoto(url, item, headers).catch(() => url)
    entry = item
  }
  const current = entry
  current.users++
  entries.delete(url)
  entries.set(url, current)
  let active = true
  return {
    address: current.address,
    result: current.result,
    release() {
      if (!active) return
      active = false
      current.last = Date.now()
      if (--current.users) return
      if (entries.get(url) !== current || !current.address) discard(url, current)
      else trim()
    },
  }
}
