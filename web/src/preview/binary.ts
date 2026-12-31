import { bytesView, latin, type Bytes } from './source'
import type { FileSummary } from './types'

// Keep only recognised format metadata. File contents stay out of the fallback view.
export function fileSummary(bytes: Bytes, reason?: FileSummary['reason']): FileSummary {
  const page: FileSummary = { kind: 'summary', reason }
  const magic = latin(bytes, 0, 32)
  const view = bytesView(bytes)
  const facts: [string, string][] = []
  if (magic.startsWith('SQLite format 3\0') && bytes.length >= 100) {
    page.format = 'SQLite 3'
    const size = view.getUint16(16)
    facts.push(['page-size', (size === 1 ? 65536 : size) + ' B'], ['pages', String(view.getUint32(28))])
    const encoding = ['', 'UTF-8', 'UTF-16 LE', 'UTF-16 BE'][view.getUint32(56)]
    if (encoding) facts.push(['encoding', encoding])
  } else if (magic.startsWith('MZ')) {
    page.format = 'Windows'
    if (bytes.length >= 64) {
      const p = view.getUint32(60, true)
      if (p + 26 <= bytes.length && latin(bytes, p, p + 4) === 'PE\0\0') {
        page.format = 'Windows PE'
        const architecture = new Map([
          [0x8664, 'x64'],
          [0x14c, 'x86'],
          [0xaa64, 'ARM64'],
          [0x1c4, 'ARM'],
        ]).get(view.getUint16(p + 4, true))
        if (architecture) facts.push(['architecture', architecture])
        facts.push(['sections', String(view.getUint16(p + 6, true))])
      }
    }
  } else if (magic.startsWith('\x7fELF')) {
    page.format = 'ELF ' + (bytes[4] === 2 ? '64' : '32')
    if (bytes.length >= 20) {
      const architecture = new Map([
        [62, 'x64'],
        [3, 'x86'],
        [183, 'ARM64'],
        [40, 'ARM'],
        [243, 'RISC-V'],
      ]).get(view.getUint16(18, bytes[5] === 1))
      if (architecture) facts.push(['architecture', architecture])
    }
  } else if (
    bytes.length >= 4 &&
    [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(view.getUint32(0))
  )
    page.format = 'Mach-O'
  else if (magic.startsWith('\0asm')) page.format = 'WebAssembly'
  else if (magic.startsWith('8BPS') && bytes.length >= 26) {
    page.format = 'Photoshop'
    facts.push(
      ['dimensions', view.getUint32(18) + ' × ' + view.getUint32(14)],
      ['channels', String(view.getUint16(12))],
      ['depth', view.getUint16(22) + ' bit'],
    )
  } else if (magic.startsWith('BLENDER')) {
    page.format = 'Blender'
    if (/^\d{3}$/.test(magic.slice(9, 12))) facts.push(['version', magic[9] + '.' + magic.slice(10, 12)])
  } else if (magic.startsWith('AutoCAD') || /^AC10\d\d/.test(magic)) page.format = 'AutoCAD'
  else if (magic.startsWith('RIFF')) page.format = 'RIFF'
  else if (magic.startsWith('MThd') && bytes.length >= 14) {
    page.format = 'MIDI'
    facts.push(['tracks', String(view.getUint16(10))])
  } else if (magic.startsWith('fLaC')) page.format = 'FLAC'
  else if (magic.slice(4, 8) === 'ftyp') page.format = 'ISO BMFF'
  else if (magic.startsWith('OggS')) page.format = 'Ogg'
  else if (magic.startsWith('%PDF-')) page.format = 'PDF'
  else if (magic.startsWith('PK\x03\x04')) page.format = 'ZIP'
  else if (bytes[0] === 208 && bytes[1] === 207) page.format = 'Microsoft OLE'
  if (facts.length) page.facts = facts
  return page
}
