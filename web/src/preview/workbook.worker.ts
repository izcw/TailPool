import { CFB, read, utils, type CellObject } from '@e965/xlsx'
import { gridLimit, type Article, type Page, type Table } from './types'

type Job = { data: ArrayBuffer; suffix: string; compact: boolean; index: number }
export type SheetResult = { page: Page; labels?: string[]; locked?: boolean }

// Only formatted strings leave the worker. No HTML conversion, formula
// evaluation, hyperlinks, macros, external connections or embedded objects.
function workbook({ data, index, compact }: Job): SheetResult {
  const limit = gridLimit(compact)
  const book = read(data, {
    type: 'array',
    sheets: [index],
    sheetRows: limit.rows + 1,
    cellHTML: false,
    cellText: true,
    bookVBA: false,
    cellFormula: true,
    cellNF: false,
    cellStyles: false,
    dense: false,
  })
  const labels = book.SheetNames.slice(0, 200)
  const tab = book.Sheets[labels[index]]
  if (!tab) throw Error('Sheet')
  const result: Table = { kind: 'table', rows: [] }
  if (tab['!ref']) {
    const range = utils.decode_range(tab['!ref']),
      full = utils.decode_range(tab['!fullref'] || tab['!ref'])
    result.colStart = range.s.c
    result.rowStart = range.s.r
    const cols = Math.min(limit.cols, range.e.c - range.s.c + 1)
    const rows = Math.min(limit.rows, Math.floor(limit.cells / Math.max(1, cols)), range.e.r - range.s.r + 1)
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 0 || rows < 0) throw Error('Range')
    let chars = 0
    for (let r = 0; r < rows && chars < limit.chars; r++) {
      const row: string[] = []
      for (let c = 0; c < cols; c++) {
        const key = utils.encode_cell({ r: range.s.r + r, c: range.s.c + c })
        const cell: CellObject | undefined = tab[key]
        const raw = cell?.v != null ? (cell.w ?? utils.format_cell(cell)) : cell?.f ? '=' + cell.f : ''
        let value = String(raw)
        if (value.length > 8192 || chars + value.length > limit.chars) {
          result.partial = true
          value = value.slice(0, Math.min(8192, Math.max(0, limit.chars - chars)))
        }
        row.push(value)
        chars += value.length
      }
      result.rows.push(row)
    }
    result.partial ||=
      full.e.r >= range.s.r + result.rows.length ||
      full.e.c >= range.s.c + cols ||
      book.SheetNames.length > labels.length
  }
  return { page: result, labels }
}

type Compound = {
  FullPaths: string[]
  FileIndex: { type: number; name: string; size: number; content?: Uint8Array }[]
}
function entry(cfb: Compound, name: string) {
  const member = cfb.FileIndex.find((e) => e.name === name)
  if (!member?.content || member.size > 20 * 1024 ** 2) throw Error('Stream')
  return member.content
}
const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength)
const decode = (bytes: Uint8Array, compressed = false) =>
  new TextDecoder(compressed ? 'windows-1252' : 'utf-16le').decode(bytes)

// The Word 97-2003 piece table records both byte offsets and encodings.
// Restrict it to the main text story; discard embedded field instructions.
function word(cfb: Compound, limit: number) {
  const bytes = entry(cfb, 'WordDocument'),
    doc = view(bytes)
  if (doc.getUint16(0, true) !== 0xa5ec) throw Error('FIB')
  const flags = doc.getUint16(10, true)
  if (flags & 0x8100) throw Error('Encrypted')
  const table = view(entry(cfb, flags & 0x200 ? '1Table' : '0Table'))
  const count = Math.min(limit, doc.getUint32(76, true))
  let at = doc.getUint32(418, true)
  const end = at + doc.getUint32(422, true)
  if (end > table.byteLength) throw Error('CLX')
  while (at < end && table.getUint8(at) === 1) at += 3 + table.getUint16(at + 1, true)
  if (table.getUint8(at) !== 2) throw Error('CLX')
  const size = table.getUint32(at + 1, true),
    pieces = (size - 4) / 12
  at += 5
  if (at + size > end || !Number.isInteger(pieces) || pieces > 20000) throw Error('Pieces')
  let text = ''
  for (let i = 0; i < pieces && text.length < count; i++) {
    const from = table.getUint32(at + 4 * i, true),
      to = table.getUint32(at + 4 * i + 4, true)
    if (from >= count) break
    const fc = table.getUint32(at + 4 * (pieces + 1) + 8 * i + 2, true)
    const compressed = !!(fc & 0x40000000)
    const start = (fc & 0x3fffffff) / (compressed ? 2 : 1)
    const length = Math.min(count - from, to - from) * (compressed ? 1 : 2)
    if (length < 0 || start + length > bytes.length) throw Error('Invalid piece')
    text += decode(bytes.subarray(start, start + length), compressed)
  }
  return text
    .replace(/\x13[^\x14\x15]*[\x14\x15]/g, '')
    .replace(/[\x07\x0b\x0c\r]/g, '\n')
    .replace(/[\x00-\x08\x0e-\x1f]/g, '')
}

function slides(data: Uint8Array, limit: number) {
  const v = view(data)
  const strings = new Set<string>()
  let total = 0,
    records = 0
  function collect(p: number, end: number, depth: number) {
    if (depth > 24) return
    while (p + 8 <= end && total < limit && ++records < 100000) {
      const container = (v.getUint16(p, true) & 15) === 15
      const type = v.getUint16(p + 2, true)
      const next = p + 8 + v.getUint32(p + 4, true)
      if (next > end) break
      if (container) collect(p + 8, next, depth + 1)
      else if (type === 4000 || type === 4008) {
        const text = decode(data.subarray(p + 8, Math.min(next, p + 8 + limit * 2)), type === 4008).trim()
        if (text && !strings.has(text)) {
          strings.add(text)
          total += text.length
        }
      }
      p = next
    }
  }
  collect(0, data.length, 0)
  return Array.from(strings).join('\n').slice(0, limit)
}

function compound({ data, compact }: Job): SheetResult {
  const db = CFB.read(new Uint8Array(data), { type: 'array' }) as Compound
  const limit = compact ? 1024 : 256000
  const has = (name: string) => db.FileIndex.some((e) => e.name === name)
  if (has('EncryptedPackage') || has('EncryptionInfo')) throw Error('Encrypted')
  let text = ''
  if (has('WordDocument')) text = word(db, limit)
  else if (has('PowerPoint Document')) text = slides(entry(db, 'PowerPoint Document'), limit)
  else if (has('__properties_version1.0')) {
    text = ['0037', '0C1A', '0E04', '1000']
      .map((k) => {
        const label = '__substg1.0_' + k
        if (has(label + '001F')) return decode(entry(db, label + '001F')).slice(0, limit)
        return has(label + '001E') ? decode(entry(db, label + '001E'), true).slice(0, limit) : ''
      })
      .filter(Boolean)
      .join('\n')
  }
  if (text.trim()) {
    const lines = text.split(/\r?\n/).filter((v) => v.trim())
    const page: Article = {
      kind: 'article',
      blocks: lines.slice(0, compact ? 9 : 2000).map((text, i) => ({ kind: i ? 'p' : 'heading', text })),
      partial: lines.length > 2000 || text.length >= limit,
    }
    return { page }
  }
  const entries = db.FileIndex.slice(0, 2500).flatMap((e, i) =>
    e.type === 2 && e.size > 0 && e.name.charCodeAt(0) !== 1
      ? [{ name: (db.FullPaths[i] || e.name).replace(/^[^/]+\//, ''), size: e.size, folder: false }]
      : [],
  )
  if (!entries.length) throw Error('Empty container')
  return { page: { kind: 'archive', format: 'OLE', entries, partial: db.FileIndex.length > 2500 } }
}

self.onmessage = (event: MessageEvent<Job>) => {
  const job = event.data
  try {
    const ole = new Uint8Array(job.data)[0] === 0xd0
    const readBook = /^(xlsx?|xlsb|xlsm|xlt[xm]?|ods|ots|numbers|et|dbf|sylk|slk|dif|fods)$/.test(job.suffix)
    self.postMessage(ole && !readBook ? compound(job) : workbook(job))
  } catch (err) {
    self.postMessage({ locked: /encrypt|password/i.test(String(err)) })
  }
}
