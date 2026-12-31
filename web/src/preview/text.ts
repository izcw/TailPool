import type { Article, Block, Publication, ReaderInput } from './types'
import { latin, MiB, textValue, type Bytes } from './source'
import { delimited } from './table'

function contact(text: string): Article {
  const blocks: Block[] = []
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
  const common: Record<string, string> = {
    FN: '姓名',
    ORG: '单位',
    TEL: '电话',
    EMAIL: '邮箱',
    ADR: '地址',
    URL: '网址',
    TITLE: '职位',
    DTSTART: '开始',
    DTEND: '结束',
    LOCATION: '地点',
    SUMMARY: '主题',
    NOTE: '备注',
    DESCRIPTION: '说明',
    ATTENDEE: '参与者',
  }
  for (const line of lines) {
    const p = line.indexOf(':')
    if (p < 0) continue
    const field = line.slice(0, p).split(';')[0].split('.').pop()!.toUpperCase()
    if (!Object.hasOwn(common, field)) continue
    let value = line
      .slice(p + 1)
      .replace(/\\n/gi, '\n')
      .replace(/\\([,;\\])/g, '$1')
      .replace(/^mailto:/i, '')
    if (field.startsWith('DT'))
      value = value
        .replace(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d)?(Z?)$/, '$1-$2-$3 $4:$5$6')
        .replace(/ :$/, '')
    if (field === 'ADR' || field === 'ORG') value = value.split(';').filter(Boolean).join(' · ')
    if (field === 'FN' || field === 'SUMMARY') blocks.push({ kind: 'heading', text: value })
    else
      blocks.push({
        kind: 'p',
        text: value,
        spans: [{ text: common[field] + '   ', bold: true }, { text: value }],
      })
    if (blocks.length >= 600) break
  }
  return { kind: 'article', blocks, partial: blocks.length >= 600 }
}

// Decode the printable portion only. Discard formatting tables, objects,
// binary data and fields. Escapes stay text rather than becoming markup.
function richText(data: Bytes) {
  const input = latin(data)
  const codepage = input.match(/\\ansicpg(\d+)/)?.[1]
  const charset =
    codepage === '936'
      ? 'gb18030'
      : codepage === '950'
        ? 'big5'
        : codepage === '932'
          ? 'shift_jis'
          : 'windows-1252'
  const decoder = new TextDecoder(charset)
  let result = '',
    skip = false,
    uc = 1,
    ignore = 0
  const states: { skip: boolean; uc: number }[] = []
  const tokens = /\\(?:'[a-f0-9]{2}|[a-z]+-?\d* ?|.)|[{}]|[^\\{}\r\n]/gi
  let raw: number[] = []
  function flush() {
    if (raw.length) {
      result += decoder.decode(new Uint8Array(raw))
      raw = []
    }
  }
  for (let token = tokens.exec(input); token; token = tokens.exec(input)) {
    const c = token[0]
    if (!skip && c.startsWith("\\'")) {
      if (ignore) ignore--
      else raw.push(parseInt(c.slice(2), 16))
      continue
    }
    flush()
    if (c === '{') {
      if (states.length > 200) break
      states.push({ skip, uc })
    } else if (c === '}') {
      const state = states.pop()
      skip = !!state?.skip
      uc = state?.uc ?? 1
    } else if (c.startsWith('\\')) {
      const [, key, n] = /^\\([a-z]+|.)(-?\d*)/i.exec(c) || []
      if (key === 'bin') {
        tokens.lastIndex += Math.max(0, Number(n) || 0)
        continue
      }
      if (
        [
          '*',
          'fonttbl',
          'colortbl',
          'stylesheet',
          'info',
          'pict',
          'object',
          'filetbl',
          'fldinst',
          'header',
          'footer',
          'listtable',
          'listoverridetable',
          'themedata',
          'datastore',
          'xmlnstbl',
        ].includes(key)
      )
        skip = true
      if (skip) continue
      if (key === 'uc') uc = Math.min(16, Math.max(0, Number(n)))
      if (key === 'u') {
        result += String.fromCharCode(Number(n) & 65535)
        ignore = uc
      }
      if (['par', 'line', 'row'].includes(key)) result += '\n'
      if (['tab', 'cell'].includes(key)) result += '\t'
      if (['\\', '{', '}'].includes(key)) result += key
      if (key === '~') result += ' '
    } else if (!skip) {
      if (ignore) ignore--
      else result += c
    }
  }
  flush()
  return result.trim()
}

export async function mail(data: Bytes, compact: boolean): Promise<Publication> {
  const { default: PostalMime } = await import('postal-mime')
  const result = await PostalMime.parse(data, {
    maxNestingDepth: 14,
    maxHeadersSize: 128 * 1024,
    maxPartCount: 120,
    maxRfc822NestingDepth: 1,
  })
  const blocks: Block[] = []
  const title = result.subject
  const author = result.from && [result.from.name, result.from.address].filter(Boolean).join(' · ')
  if (title) blocks.push({ kind: 'title', text: title })
  if (author) blocks.push({ kind: 'heading', text: author })
  if (result.date) blocks.push({ kind: 'quote', text: result.date })
  if (result.text) blocks.push({ kind: 'p', text: result.text.slice(0, compact ? 1200 : 400000) })
  else if (result.html) {
    const { markup } = await import('./markup')
    blocks.push(...(await markup(result.html, compact)).blocks)
  }
  for (const item of result.attachments.slice(0, 30)) {
    if (item.filename) blocks.push({ kind: 'bullet', text: item.filename })
  }
  if (!blocks.length) throw Error('Message')
  return {
    first: { kind: 'article', blocks, partial: (result.text?.length ?? 0) > 400000 },
    details: { title, author },
  }
}

const textSuffix =
  /^(txt|log|mdx?|markdown|mdown|tex|text|rtf|rst|org|nfo|adoc|json[cl5]?|ipynb|geojson|xml|xsl|csv|tsv|ya?ml|ini|properties|toml|env|conf|cfg|config|srt|vtt|lrc|ass|sub|cue|ics|vcf|url|gpx|kml|html?|xhtml|css|less|scss|sass|vue|svelte|jsx?|tsx?|[mc][jt]s|c|h|cs|cc|cpp|cxx|hpp|m|mm|swift|go|java|scala|kt|kts|dart|rs|lua|sh|zsh|bash|ps1|bat|cmd|sql|php|py|rb|pl|r|matlab|diff|patch|proto|gradle|dockerfile|gitignore|gitattributes|editorconfig|lock|tf|graphql|glsl|vert|frag|asm|dxf|step|stp|plist|obj|wkt|stl)$/
export async function plain(input: ReaderInput, head: Bytes): Promise<Publication | undefined> {
  const { source, signal, suffix, compact } = input
  const recognized = textSuffix.test(suffix)
  if (!textValue(head, head.length < source.size, recognized)) return
  const length = Math.min(source.size, compact ? 4096 : MiB)
  const data = head.length >= length ? head.subarray(0, length) : await source.read(0, length, signal)
  const partial = source.size > length
  const parsed = textValue(data, partial, recognized)
  if (!parsed) return
  const { value, encoding } = parsed
  const details = { encoding }
  if ((suffix === 'json' || suffix === 'geojson') && !partial) {
    return { first: { kind: 'plain', value: prettyJSON(value), encoding }, details }
  }
  if (suffix === 'tsv' || suffix === 'csv') {
    const first = delimited(value, suffix === 'tsv', compact)
    first.partial ||= partial
    return { first, details }
  }
  if (suffix === 'ics' || suffix === 'vcf') {
    const first = contact(value)
    if (first.blocks.length) return { first, details }
  }
  if (suffix === 'rtf' && value.startsWith('{\\rtf')) {
    const text = richText(data)
    if (text) return { first: { kind: 'article', blocks: [{ kind: 'p', text }], partial } }
  }
  if (/^(html?|xhtml)$/.test(suffix)) {
    const { markup } = await import('./markup')
    const first = await markup(value, compact)
    first.partial ||= partial
    if (first.blocks.length) return { first, details }
  }
  return { first: { kind: 'plain', value, encoding, partial }, details }
}

// Use JSON.parse only to validate. Re-emitting its numeric values would lose
// integer precision, duplicate keys and the source order of numeric keys.
function prettyJSON(value: string) {
  if (value.length > 400000) return value
  try {
    JSON.parse(value)
  } catch {
    return value
  }
  const tokens = value.match(/"(?:\\[\s\S]|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g)
  if (!tokens || tokens.length > 110000) return value
  let out = '',
    depth = 0
  const line = () => '\n' + '  '.repeat(depth)
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === '{' || token === '[') {
      out += token
      if (tokens[i + 1] === '}' || tokens[i + 1] === ']') out += tokens[++i]
      else {
        if (++depth > 48) return value
        out += line()
      }
    } else if (token === '}' || token === ']') {
      depth--
      out += line() + token
    } else if (token === ',') out += ',' + line()
    else if (token === ':') out += ': '
    else out += token
    if (out.length > MiB) return value
  }
  return out
}
