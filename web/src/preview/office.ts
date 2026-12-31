import { latin, MiB, type Bytes } from './source'
import type { Zip } from './zip'
import type { Article, Block, Page, Publication, ReaderInput, Span } from './types'

export function xml(data: Bytes) {
  const utf = data[0] === 255 ? 'utf-16le' : data[0] === 254 ? 'utf-16be' : 'utf-8'
  const source = new TextDecoder(utf, { fatal: true }).decode(data)
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)) throw Error('External XML')
  let count = 0
  for (let i = 0; i < source.length; i++) if (source[i] === '<' && ++count > 180000) throw Error('XML limit')
  const doc = new DOMParser().parseFromString(source, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw Error('Invalid XML')
  return doc.documentElement
}
const all = (node: Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name))
const first = (node: Element, name: string) => node.getElementsByTagNameNS('*', name)[0]
const attr = (node: Element | undefined, name: string) =>
  node ? Array.from(node.attributes).find((a) => a.localName === name)?.value || '' : ''
const readXML = async (zip: Zip, path: string, signal: AbortSignal, limit = 6 * MiB) =>
  xml(await zip.read(path, limit, signal))

// Resolve references *inside the package only*. An external relationship,
// drive path or network location must never reach fetch, img.src or a link.
export function member(base: string, path: string) {
  try {
    path = decodeURIComponent(path.split(/[?#]/)[0])
  } catch {
    return ''
  }
  if (!path || /[:\\\x00]/.test(path) || path.startsWith('//')) return ''
  const stack = path.startsWith('/') ? [] : base.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!stack.length) return ''
      stack.pop()
    } else if (part && part !== '.') stack.push(part)
  }
  return stack.join('/')
}
async function relations(zip: Zip, part: string, signal: AbortSignal) {
  const path = part.replace(/([^/]+)$/, '_rels/$1.rels')
  const map = new Map<string, string>()
  if (zip.has(path)) {
    const rel = await readXML(zip, path, signal, MiB)
    for (const item of all(rel, 'Relationship')) {
      if (attr(item, 'TargetMode').toLowerCase() === 'external') continue
      const name = member(part, attr(item, 'Target'))
      if (name && zip.has(name)) map.set(attr(item, 'Id'), name)
    }
  }
  return map
}

export function raster(data: Bytes) {
  const header = latin(data, 0, 14)
  const format =
    data[0] === 255 && data[1] === 216 && data[2] === 255
      ? 'jpeg'
      : data[0] === 137 && header.slice(1, 8) === 'PNG\r\n\x1a\n'
        ? 'png'
        : /^GIF8[79]a/.test(header)
          ? 'gif'
          : header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP'
            ? 'webp'
            : header.startsWith('BM') && header.slice(6, 10) === '\0\0\0\0'
              ? 'bmp'
              : ''
  if (!format) throw Error('Not a raster image')
  return new Blob([data], { type: 'image/' + format })
}

export function pictures(zip: Zip, signal: AbortSignal, compact: boolean) {
  let remaining = (compact ? 1 : 10) * MiB,
    count = compact ? 1 : 12
  return async (path: string, alt?: string): Promise<Block | undefined> => {
    const entry = zip.lookup(path)
    if (!entry || entry.size > remaining || count <= 0) return
    remaining -= entry.size
    count--
    try {
      const blob = raster(await zip.read(path, 5 * MiB, signal))
      return { kind: 'image', blob, alt }
    } catch {
      signal.throwIfAborted()
    }
  }
}

function paragraphs(node: Element) {
  const spans: Span[] = []
  for (const run of all(node, 'r')) {
    let text = ''
    for (const e of Array.from(run.children)) {
      if (e.localName === 't') text += e.textContent
      else if (e.localName === 'tab') text += '\t'
      else if (e.localName === 'br' || e.localName === 'cr') text += '\n'
    }
    if (!text) continue
    const style = first(run, 'rPr')
    const bold = style && (!!first(style, 'b') || attr(style, 'b') === '1')
    const italic = style && (!!first(style, 'i') || attr(style, 'i') === '1')
    const last = spans.at(-1)
    if (last && last.bold === bold && last.italic === italic) last.text += text
    else spans.push({ text, bold, italic })
  }
  return spans
}

function grid(node: Element, odf: boolean, compact: boolean): Block {
  const rows = all(node, odf ? 'table-row' : 'tr')
    .slice(0, compact ? 5 : 150)
    .map((row) =>
      Array.from(row.children)
        .filter((el) => el.localName === (odf ? 'table-cell' : 'tc'))
        .slice(0, compact ? 4 : 24)
        .map((cell) =>
          all(cell, 'p')
            .map((p) =>
              odf
                ? p.textContent
                : all(p, 't')
                    .map((e) => e.textContent)
                    .join(''),
            )
            .join('\n')
            .slice(0, 2048),
        ),
    )
  return { kind: 'grid', rows }
}

async function officePage(
  zip: Zip,
  part: string,
  root: Element,
  signal: AbortSignal,
  compact: boolean,
  odf: boolean,
  slide: boolean,
): Promise<Article> {
  const blocks: Block[] = []
  const links = odf ? new Map<string, string>() : await relations(zip, part, signal)
  const getPicture = pictures(zip, signal, compact)
  const pending = Array.from(root.children).reverse()
  let chars = 0,
    visited = 0
  while (pending.length && blocks.length < (compact ? 9 : 2000) && chars < (compact ? 2000 : 500000)) {
    const node = pending.pop()!,
      tag = node.localName
    if (++visited > 40000) break
    if (tag === 'tbl' || tag === 'table') {
      const data = grid(node, odf, compact)
      if (data.kind === 'grid') for (const row of data.rows) for (const cell of row) chars += cell.length
      blocks.push(data)
      continue
    }
    if (tag === 'p' || (odf && tag === 'h')) {
      const spans = odf ? undefined : paragraphs(node)
      const text = (spans ? spans.map((s) => s.text).join('') : node.textContent || '').trim()
      const style = attr(first(node, 'pStyle'), 'val')
      if (text) {
        const kind =
          tag === 'h' || /^(heading|标题)/i.test(style)
            ? 'heading'
            : /^(title|题名)/i.test(style) || (slide && !blocks.some((b) => b.kind === 'title'))
              ? 'title'
              : first(node, 'numPr') || first(node, 'buChar')
                ? 'bullet'
                : 'p'
        blocks.push({ kind, text, spans: spans?.length && spans.length < 500 ? spans : undefined })
        chars += text.length
      }
      for (const el of all(node, odf ? 'image' : 'blip').slice(0, 12)) {
        const img = await getPicture(
          odf ? member(part, attr(el, 'href')) : links.get(attr(el, 'embed')) || '',
        )
        if (img) blocks.push(img)
      }
      continue
    }
    if (tag === 'blip' || tag === 'image') {
      const img = await getPicture(
        odf ? member(part, attr(node, 'href')) : links.get(attr(node, 'embed')) || '',
      )
      if (img) blocks.push(img)
      continue
    }
    if (['del', 'notes', 'script', 'binary-data', 'object', 'annotation', 'tracked-changes'].includes(tag))
      continue
    for (let i = node.children.length - 1; i >= 0; i--) pending.push(node.children[i])
  }
  return { kind: 'article', blocks, slide, partial: !!pending.length }
}

async function deck(
  count: number,
  load: (index: number, stop: AbortSignal) => Promise<Page>,
  signal: AbortSignal,
): Promise<Publication> {
  if (!count) throw Error('Empty slide deck')
  return {
    first: await load(0, signal),
    details: { slides: count },
    pages: { mode: 'slides', labels: Array.from({ length: count }, (_, i) => String(i + 1)), load },
  }
}
export async function office(zip: Zip, { compact, signal }: ReaderInput): Promise<Publication> {
  if (zip.has('word/document.xml')) {
    const part = 'word/document.xml'
    const doc = await readXML(zip, part, signal)
    const page = await officePage(zip, part, first(doc, 'body'), signal, compact, false, false)
    return { first: page }
  }
  if (zip.has('ppt/presentation.xml')) {
    const part = 'ppt/presentation.xml'
    const links = await relations(zip, part, signal)
    const slides = all(await readXML(zip, part, signal), 'sldId')
      .map((el) => links.get(el.getAttribute('r:id') || ''))
      .filter((s): s is string => !!s)
    const paths = slides.length
      ? slides
      : zip.entries
          .map((e) => e.name)
          .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
          .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    return deck(
      paths.length,
      async (i, stop) =>
        officePage(zip, paths[i], await readXML(zip, paths[i], stop), stop, compact, false, true),
      signal,
    )
  }
  if (zip.has('content.xml')) {
    const doc = await readXML(zip, 'content.xml', signal),
      body = first(doc, 'body') || doc
    const pages = all(body, 'page')
    if (pages.length)
      return deck(
        pages.length,
        (i, stop) => officePage(zip, 'content.xml', pages[i], stop, compact, true, true),
        signal,
      )
    return { first: await officePage(zip, 'content.xml', body, signal, compact, true, false) }
  }
  throw Error('Document')
}

export async function epub(zip: Zip, input: ReaderInput): Promise<Publication> {
  const { signal, compact } = input
  const root = await readXML(zip, 'META-INF/container.xml', signal, 128 * 1024)
  const path = member('', attr(first(root, 'rootfile'), 'full-path'))
  const packageDoc = await readXML(zip, path, signal, MiB)
  const title = first(packageDoc, 'title')?.textContent?.slice(0, 180)
  const author = first(packageDoc, 'creator')?.textContent?.slice(0, 180)
  const manifest = new Map(
    all(packageDoc, 'item').map((el) => [attr(el, 'id'), member(path, attr(el, 'href'))]),
  )
  const spine = all(packageDoc, 'itemref')
    .map((el) => manifest.get(attr(el, 'idref')))
    .filter((v): v is string => !!v && zip.has(v))
  if (!spine.length) throw Error('Missing chapters')
  async function load(i: number, stop: AbortSignal): Promise<Page> {
    const { markup } = await import('./markup')
    const data = await zip.read(spine[i], 2 * MiB, stop)
    const image = pictures(zip, stop, compact)
    return markup(new TextDecoder().decode(data), compact, (src, alt) => image(member(spine[i], src), alt))
  }
  return {
    first: await load(0, signal),
    details: { title, author },
    pages: {
      mode: 'chapters',
      labels: spine.map((n) =>
        n
          .split('/')
          .at(-1)!
          .replace(/\.x?html?$/i, ''),
      ),
      load,
    },
  }
}
