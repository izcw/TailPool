// Keep only small, sanitized JPEGs for this tab. After a reload we send
// their tags first and wait for permission before displaying any pixels.
type Screen = { tag: string; url: string; checked: number }
const limit = 65 // host and up to 64 linked computers
const maxBytes = 64 * 1024
const jpeg = 'data:image/jpeg;base64,'
const maxDataLength = jpeg.length + 4 * Math.ceil(maxBytes / 3)
const maxSessionLength = 1_500_000
export const wallpaperGrace = 60_000
const key = 'pf.wallpapers.v1.' + (location.pathname === '/manage' ? 'local' : 'shared')
const cache = new Map<string, Screen>()

function valid(tag: string, url: string) {
  return (
    /^"[0-9a-f]{64}"$/.test(tag) &&
    url.length <= maxDataLength &&
    /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]*={0,2}$/.test(url)
  )
}

try {
  const saved = JSON.parse(sessionStorage.getItem(key) || '[]')
  if (Array.isArray(saved)) {
    for (const row of saved.slice(-limit)) {
      if (!Array.isArray(row)) continue
      const [id, tag, url] = row
      if (typeof id === 'string' && typeof tag === 'string' && typeof url === 'string' && valid(tag, url)) {
        cache.set(id, { tag, url, checked: 0 })
      }
    }
  }
} catch {
  // Storage can be unavailable in private browsing. Memory still works.
}

export function cachedWallpaper(id: string) {
  return cache.get(id)
}

export function recentWallpaper(id: string) {
  const image = cache.get(id)
  return image?.checked && Date.now() - image.checked < wallpaperGrace ? image.url : ''
}

export function cacheWallpaper(id: string, tag: string, url: string) {
  const previous = cache.get(id)
  cache.delete(id)
  cache.set(id, { tag, url, checked: Date.now() })
  const evict = cache.size > limit
  if (evict) cache.delete(cache.keys().next().value!)
  if (!evict && (previous?.url || '') === url && (previous?.tag || '') === tag) return
  const entries = []
  let remaining = maxSessionLength
  for (const [device, image] of [...cache].reverse()) {
    if (!valid(image.tag, image.url)) continue
    remaining -= image.url.length
    if (remaining < 0) break
    entries.unshift([device, image.tag, image.url])
  }
  try {
    if (entries.length) sessionStorage.setItem(key, JSON.stringify(entries))
    else sessionStorage.removeItem(key)
  } catch {
    // Never leave a replaced or revoked thumbnail in a full storage area.
    try {
      sessionStorage.removeItem(key)
    } catch {
      /* disabled */
    }
  }
}

export function thumbnailUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
