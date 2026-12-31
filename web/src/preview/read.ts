import { ext, type FileItem } from '../model'
import { fileSource, latin, MiB, readStream, textValue } from './source'
import type { Archive, FileSummary, Page, Publication, ReaderInput } from './types'
import { fileSummary } from './binary'
import { zipDirectory, type Zip, type Listing } from './zip'
import { office, epub, raster } from './office'
import { mail, plain } from './text'
import { spreadsheet } from './workers'

const books = /^(xlsx?|xlsb|xlsm|xlt[xm]?|ods|ots|numbers|et|dbf|sylk|slk|dif|fods)$/
const drawing =
  /^(svgz?|cur|ico|psd|psb|blend|indd|ai|eps|raw|nef|nrw|dng|cr[23w]|arw|orf|raf|rw2|pef|sr[w2]|3fr|erf|x3f|gpl|ase|pal)$/
const compressed =
  /^(tar|t[bgx]z2?|txz|tzst|gz|bz2?|xz|zst|lzma?|lz4|rar|cbr|cb7|7z|cab|iso|cpio|deb|rpm|ar|lha|lzh|xar|warc|z)$/

function archive(
  entries: Listing[],
  format: string,
  partial = false,
  member?: Archive['member'],
): Publication {
  let files = 0,
    expanded = 0,
    encrypted = false
  for (const e of entries) {
    if (!e.folder) {
      files++
      expanded += e.size
    }
    if (e.encrypted) encrypted = true
  }
  return {
    first: { kind: 'archive', format, entries, partial, member },
    details: { files, expanded, encrypted },
  }
}

async function packed(input: ReaderInput, zip: Zip): Promise<Publication> {
  const { suffix, signal, compact } = input
  const { entries, has } = zip
  // Read a selected member only. Never extract an archive to disk, follow
  // member paths, or automatically decompress the rest of the package.
  const member: Archive['member'] = (entry) => {
    const info = zip.lookup(entry.name)
    const max = 8 * MiB
    if (
      !info ||
      info !== entry ||
      info.encrypted ||
      info.folder ||
      info.size > max ||
      info.compressed > max + 65536 ||
      (info.method !== 0 && info.method !== 8)
    )
      return
    return (stop) => zip.read(entry.name, max, stop)
  }
  const fallback = archive(entries, 'ZIP', false, compact ? undefined : member)
  if (fallback.details?.encrypted) return fallback
  try {
    if (has('xl/workbook.xml') || has('xl/workbook.bin') || books.test(suffix)) {
      return await spreadsheet(input, zip)
    }
    if (has('word/document.xml') || has('ppt/presentation.xml') || has('content.xml'))
      return await office(zip, input)
    if (has('META-INF/container.xml')) return await epub(zip, input)
    if (suffix === 'cbz') {
      const names = entries
        .filter(
          (e) => !e.folder && /\.(jpe?g|png|webp|gif|bmp)$/i.test(e.name) && !e.name.startsWith('__MACOSX/'),
        )
        .map((e) => e.name)
      const sort = new Intl.Collator(undefined, { numeric: true })
      names.sort(sort.compare)
      if (names.length) {
        const load = async (i: number, stop: AbortSignal): Promise<Page> => ({
          kind: 'image',
          blob: raster(await zip.read(names[i], (compact ? 3 : 16) * MiB, stop)),
        })
        return {
          first: await load(0, signal),
          details: { pages: names.length },
          pages: { mode: 'images', labels: names, load },
        }
      }
    }
    if (/^(pages|key|numbers|kra|ora|sketch|xd|3mf|afdesign|fig|usdz|procreate|odg|sldx)$/.test(suffix)) {
      const image = [
        'mergedimage.png',
        'preview.jpg',
        'previews/preview.png',
        'QuickLook/Preview.jpg',
        'QuickLook/Thumbnail.jpg',
        'Metadata/thumbnail.png',
        'Thumbnails/thumbnail.png',
        'QuickLook/Thumbnail.png',
        'preview.png',
        'thumbnail.png',
      ].find(has)
      if (image)
        return {
          first: {
            kind: 'image',
            blob: raster(await zip.read(image, (compact ? 3 : 12) * MiB, signal)),
            extracted: true,
          },
          details: fallback.details,
        }
    }
    return fallback
  } catch {
    signal.throwIfAborted()
    // An unsupported office variant can still expose its package directory.
    return archive(entries, 'ZIP', true)
  }
}

export async function readPreview(
  item: FileItem,
  compact: boolean,
  signal: AbortSignal,
): Promise<Publication> {
  const source = fileSource(item)
  const { name } = item
  const suffix = ext(name)
  const input: ReaderInput = { source, signal, name, suffix, compact }
  const head = await source.read(0, Math.min(source.size, compact ? 4096 : 8192), signal)
  const failure = (reason?: FileSummary['reason']): Publication => ({ first: fileSummary(head, reason) })
  const binaryProject = /^(blend\d*|ps[db]|indd|dwg|bin|exe|dll|msi|dmg|wasm|glb)$/.test(suffix)
  if (!head.length) return binaryProject ? failure() : { first: { kind: 'plain', value: '', encoding: '' } }
  const signature = latin(head, 0, 12)
  // Many Illustrator and print-source files contain a complete PDF.
  if (/^%PDF-[12]\.\d/.test(signature)) return { first: { kind: 'pdf' } }
  try {
    if (/^PK[\x03\x05\x07][\x04\x06\x08]/.test(signature) || /^(zip|zipx|jar|apk|cbz)$/.test(suffix)) {
      if (
        !compact &&
        source.size > 65536 &&
        source.size <= 2 * MiB &&
        /^(doc[xm]|ppt[xm]|od[tp]|epub)$/.test(suffix)
      )
        await source.read(0, source.size, signal)
      return await packed(input, await zipDirectory(source, signal))
    }
    if (
      (head[0] === 208 && head[1] === 207 && head[2] === 17 && head[3] === 224) ||
      /^(dbf|slk|sylk|dif|fods)$/.test(suffix)
    )
      return await spreadsheet(input)
    if (/^(eml|emlx|mht|mhtml)$/.test(suffix)) {
      if (source.size > (compact ? 1 : 8) * MiB) return failure('limit')
      const data = await source.read(0, source.size, signal)
      const firstLF = data.indexOf(10)
      const len = suffix === 'emlx' ? Number(latin(data, 0, firstLF)) : 0
      return await mail(len > 0 ? data.subarray(firstLF + 1, firstLF + 1 + len) : data, compact)
    }
    if (/^(ttf|otf|woff2?|ttc)$/.test(suffix)) {
      if (source.size > (compact ? 3 : 24) * MiB) return failure('limit')
      if (!/^(OTTO|wOF[F2]|\x00\x01\x00\x00|true|ttcf)/.test(signature)) return failure('damaged')
      return { first: { kind: 'font', data: await source.read(0, source.size, signal) } }
    }
    if (drawing.test(suffix)) {
      const { graphics } = await import('./graphics')
      const image = await graphics(input)
      if (image) return { first: image }
    }
    if (compressed.test(suffix) || /^Rar!|^7z/.test(signature) || latin(head, 257, 262) === 'ustar') {
      if (suffix === 'gz' && !name.toLowerCase().endsWith('.tar.gz') && source.size < 4 * MiB) {
        const bytes = await source.read(0, source.size, signal)
        const data = await readStream(
          new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
          2 * MiB,
          signal,
        )
        const decoded = textValue(data)
        if (decoded) return { first: { kind: 'plain', ...decoded } }
      }
      const { listArchive } = await import('./archives')
      return archive(await listArchive(input), suffix.toUpperCase() || 'Archive')
    }
    try {
      raster(head)
      if (source.size > (compact ? 3 : 20) * MiB) return failure('limit')
      return { first: { kind: 'image', blob: raster(await source.read(0, source.size, signal)) } }
    } catch {
      signal.throwIfAborted()
    }
    // Some projects start with printable headers even when they contain no usable preview.
    if (binaryProject) return failure()
    return (await plain(input, head)) || failure()
  } catch (e) {
    signal.throwIfAborted()
    const msg = String(e)
    return failure(
      /limit|too large|Invalid range/i.test(msg) ? 'limit' : /encrypt/i.test(msg) ? 'locked' : 'damaged',
    )
  }
}
