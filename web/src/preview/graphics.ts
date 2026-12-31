import { xml } from './office'
import { bytesView, latin, MiB, readStream, type Bytes } from './source'
import type { Page, ReaderInput } from './types'

// Many vector editors put fills and outlines in style declarations.
// Convert only passive paint values to SVG attributes. Never retain CSS,
// follow URLs, or hand arbitrary selectors to the browser.
const paints = new Set(
  (
    'fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin ' +
    'stroke-miterlimit stroke-opacity stroke-dasharray stroke-dashoffset opacity color ' +
    'stop-color stop-opacity font-size font-weight font-style text-anchor'
  ).split(' '),
)
function applyPaint(el: Element, declarations: string) {
  for (const part of declarations.split(';')) {
    const i = part.indexOf(':')
    if (i < 1) continue
    const key = part.slice(0, i).trim().toLowerCase()
    const value = part.slice(i + 1).trim()
    if (!paints.has(key) || value.length > 256) continue
    if (
      /^[a-z0-9.,#%+\s-]+$/i.test(value) ||
      /^(?:rgba?|hsla?)\([0-9.,%+\s/-]+\)$/i.test(value) ||
      /^url\(\s*#[\w:.-]+\s*\)$/i.test(value)
    )
      el.setAttribute(key, value)
  }
}

// Only a self-contained drawing can become an image URL. Use the browser's
// passive image decoder as a second boundary; never insert XML into the page.
export function svgPicture(data: Bytes): Blob {
  const root = xml(data)
  const ns = 'http://www.w3.org/2000/svg'
  if (root.localName !== 'svg' || root.namespaceURI !== ns) throw Error('SVG')
  const allowed = new Set(
    (
      'svg g defs path rect circle ellipse line polygon polyline text tspan title desc ' +
      'linearGradient radialGradient stop clipPath mask marker symbol use pattern textPath'
    ).split(' '),
  )
  const elements = [root, ...Array.from(root.getElementsByTagName('*'))]
  if (elements.length > 30000) throw Error('Limit')
  const classes = new Map<string, string>()
  for (const css of root.getElementsByTagName('style')) {
    const text = css.textContent || ''
    if (text.length > 65536) continue
    for (const rule of text.matchAll(/\.([\w-]+)\s*\{([^{}]*)\}/g)) {
      if (classes.size < 512 && rule[2].length <= 1024) classes.set(rule[1], rule[2])
    }
  }
  for (const el of elements) {
    if (el.namespaceURI !== ns || !allowed.has(el.localName)) {
      el.remove()
      continue
    }
    if (classes.size)
      for (const name of Array.from(el.classList).slice(0, 8)) {
        const rule = classes.get(name)
        if (rule) applyPaint(el, rule)
      }
    const style = el.getAttribute('style')
    if (style) applyPaint(el, style)
    for (const a of Array.from(el.attributes)) {
      const key = a.localName.toLowerCase()
      const value = a.value.trim()
      if (
        key === 'style' ||
        key === 'base' ||
        key === 'src' ||
        key.startsWith('on') ||
        (key === 'href' && !/^#[\w:.-]+$/.test(value)) ||
        (/url\s*\(|@|[\\]/i.test(value) && !/^url\(\s*#[\w:.-]+\s*\)$/i.test(value))
      )
        el.removeAttributeNode(a)
    }
  }
  if (!root.getAttribute('viewBox')) {
    const w = parseFloat(root.getAttribute('width') || ''),
      h = parseFloat(root.getAttribute('height') || '')
    if (w > 0 && h > 0 && Number.isFinite(w + h)) root.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
  }
  return new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' })
}

function thumbnail(data: Bytes) {
  // Locate an embedded JPEG, favouring a camera's larger preview over the
  // tiny EXIF thumbnail. Only embedded bytes are used, never linked files.
  let start = -1,
    best: Bytes | undefined
  for (let i = 0; i + 1 < data.length; i++) {
    if (data[i] !== 255) continue
    if (start === -1 && data[i + 1] === 216 && data[i + 2] === 255) start = i
    if (start !== -1 && data[i + 1] === 217) {
      if (i + 2 - start > (best?.length || 0)) best = data.subarray(start, i + 2)
      start = -1
    }
  }
  return best && new Blob([best], { type: 'image/jpeg' })
}

function png(width: number, height: number, rgba: Uint8ClampedArray<ArrayBuffer>): Promise<Blob> {
  if (!width || !height || width > 8192 || height > 8192 || width * height > 10000000) throw Error('Limit')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw Error('No context')
  context.putImageData(new ImageData(rgba, width, height), 0, 0)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => {
      canvas.width = canvas.height = 0
      if (blob) resolve(blob)
      else reject(Error('Image'))
    }),
  )
}

async function blender(data: Bytes) {
  if (!/^BLENDER[_-][vV]\d{3}/.test(latin(data, 0, 12))) return
  const little = data[8] === 118,
    header = data[7] === 95 ? 20 : 24,
    view = bytesView(data)
  for (let p = 12; p + header <= data.length;) {
    const tag = latin(data, p, p + 4),
      n = view.getUint32(p + 4, little)
    p += header
    if (p + n > data.length) return
    if (tag === 'TEST' && n >= 8) {
      const w = view.getUint32(p, little),
        h = view.getUint32(p + 4, little)
      if (!w || !h || w * h > 2000000 || w * h * 4 + 8 > n) return
      const rgba = new Uint8ClampedArray(w * h * 4)
      for (let y = 0; y < h; y++) {
        const row = p + 8 + (h - y - 1) * w * 4
        rgba.set(data.subarray(row, row + w * 4), y * w * 4)
      }
      return png(w, h, rgba)
    }
    p += n
  }
}

// PSD stores an optional flattened composite after its layer data. Read
// normal 8-bit RGB/grayscale planes, including per-row PackBits compression.
async function photoshop(data: Bytes) {
  const view = bytesView(data)
  if (latin(data, 0, 4) !== '8BPS' || view.getUint16(4) !== 1 || view.getUint16(22) !== 8) return
  const h = view.getUint32(14),
    w = view.getUint32(18),
    channels = view.getUint16(12),
    mode = view.getUint16(24)
  if (
    !w ||
    !h ||
    w > 8192 ||
    h > 8192 ||
    w * h > 8000000 ||
    ![1, 3].includes(mode) ||
    channels < mode ||
    channels > 56
  )
    return
  let p = 26
  for (let i = 0; i < 3; i++) p += 4 + view.getUint32(p)
  const compression = view.getUint16(p)
  if (compression > 1) return
  p += 2
  const sizes = p
  if (compression === 1) p += h * channels * 2
  if (p > data.length || (!compression && data.length - p < w * h * mode)) return
  const rgba = new Uint8ClampedArray(w * h * 4)
  const row = new Uint8Array(w)
  for (let c = 0; c < mode; c++) {
    for (let y = 0; y < h; y++) {
      const end = p + (compression ? view.getUint16(sizes + 2 * (c * h + y)) : w)
      if (end > data.length) return
      if (!compression) row.set(data.subarray(p, end))
      else {
        let x = 0
        while (p < end && x < w) {
          const value = data[p++]
          if (value === 128) continue
          const count = value < 128 ? value + 1 : 257 - value
          if (x + count > w || p + (value < 128 ? count : 1) > end) return
          if (value < 128) {
            row.set(data.subarray(p, p + count), x)
            p += count
          } else row.fill(data[p++], x, x + count)
          x += count
        }
        if (x !== w) return
      }
      p = end
      for (let x = 0, at = y * w * 4; x < w; x++, at += 4) {
        rgba[at + c] = row[x]
        if (mode === 1) rgba[at + 1] = rgba[at + 2] = row[x]
        rgba[at + 3] = 255
      }
    }
  }
  return png(w, h, rgba)
}

function swatches(data: Bytes) {
  const text = new TextDecoder().decode(data)
  const colors: string[] = []
  const rgb = (r: number, g: number, b: number) => {
    if ([r, g, b].every((n) => n >= 0 && n <= 255))
      colors.push(
        '#' +
          [r, g, b]
            .map((n) => Math.round(n).toString(16).padStart(2, '0'))
            .join('')
            .toUpperCase(),
      )
  }
  if (text.startsWith('GIMP Palette') || text.startsWith('JASC-PAL')) {
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\b/.exec(line)
      if (m) rgb(+m[1], +m[2], +m[3])
      if (colors.length === 512) break
    }
  } else if (latin(data, 0, 4) === 'ASEF') {
    const view = bytesView(data)
    for (let p = 12; p + 6 <= data.length && colors.length < 512;) {
      const next = p + 6 + view.getUint32(p + 2)
      if (next > data.length) break
      if (view.getUint16(p) === 1) {
        const a = p + 8 + view.getUint16(p + 6) * 2
        if (a + 16 <= next && latin(data, a, a + 4) === 'RGB ')
          rgb(view.getFloat32(a + 4) * 255, view.getFloat32(a + 8) * 255, view.getFloat32(a + 12) * 255)
      }
      p = next
    }
  }
  return colors
}

export async function graphics({ source, suffix, signal, compact }: ReaderInput): Promise<Page | undefined> {
  const compressed = suffix === 'svgz'
  const psd = suffix === 'psd'
  const vector = compressed || suffix === 'svg'
  const limit = vector ? 2 * MiB : (compact ? 3 : psd ? 32 : 12) * MiB
  if ((vector || suffix === 'ico' || suffix === 'cur') && source.size > limit) throw Error('Limit')
  let data = await source.read(0, Math.min(limit, source.size), signal)
  if (compressed || (suffix === 'blend' && data[0] === 31 && data[1] === 139)) {
    data = await readStream(
      new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')),
      limit,
      signal,
    )
  }
  if (vector) return { kind: 'image', blob: svgPicture(data) }
  if (suffix === 'ico' || suffix === 'cur') {
    if (data[0] || data[1] || ![1, 2].includes(data[2]) || data[3]) throw Error('Icon')
    return { kind: 'image', blob: new Blob([data], { type: 'image/x-icon' }) }
  }
  if (/^(gpl|ase|pal)$/.test(suffix)) {
    const colors = swatches(data)
    if (colors.length) return { kind: 'palette', colors }
    return
  }
  if (psd && data.length === source.size) {
    const blob = await photoshop(data)
    if (blob) return { kind: 'image', blob }
  }
  const blob = suffix === 'blend' ? await blender(data) : thumbnail(data)
  if (blob) return { kind: 'image', blob, extracted: true }
}
