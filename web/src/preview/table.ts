import { gridLimit, type Table } from './types.ts'

export function column(n: number) {
  let name = ''
  for (n++; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

// CSV/TSV is data, not executable spreadsheet input. Never interpret formulae,
// URLs, HTML, dates or long account numbers as anything but the original text.
export function delimited(text: string, tsv = false, compact = false): Table {
  let input = text.replace(/^\ufeff/, '')
  const marker = input.match(/^sep=(.)\r?\n/i)
  if (marker) input = input.slice(marker[0].length)
  const first = input
    .slice(0, 8192)
    .split(/\r?\n/, 1)[0]
    .replace(/"(?:""|[^"])*"/g, '')
  const choices = [',', '\t', ';', '|']
  const separator =
    marker?.[1] || (tsv ? '\t' : choices.sort((a, b) => first.split(b).length - first.split(a).length)[0])
  const limit = gridLimit(compact)
  const rows: string[][] = []
  let row: string[] = [],
    field = '',
    quoted = false,
    partial = false,
    cells = 0,
    chars = 0
  function endField() {
    if (row.length < limit.cols && cells < limit.cells && chars < limit.chars) {
      row.push(field)
      chars += field.length
      cells++
    } else partial = true
    field = ''
  }
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (quoted && c === '"') {
      if (input[i + 1] === '"') {
        if (field.length < 8192) field += '"'
        i++
      } else quoted = false
    } else if (!quoted && !field && c === '"') quoted = true
    else if (!quoted && c === separator) endField()
    else if (!quoted && (c === '\r' || c === '\n')) {
      endField()
      rows.push(row)
      row = []
      if (c === '\r' && input[i + 1] === '\n') i++
      if (rows.length >= limit.rows || cells >= limit.cells || chars >= limit.chars) {
        if (i + 1 < input.length) partial = true
        break
      }
    } else if (field.length < 8192) field += c
    else partial = true
  }
  if (row.length || field || input.endsWith(separator) || (input && input.endsWith('"'))) {
    endField()
    if (rows.length < limit.rows) rows.push(row)
  }
  return { kind: 'table', rows, partial: partial || quoted }
}
