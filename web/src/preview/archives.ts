import { proxy, transfer, wrap } from 'comlink'
import workerText from 'libarchive.js/dist/worker-bundle.js?raw'
import wasmURL from 'libarchive.js/dist/libarchive.wasm?url'
import { MiB } from './source'
import type { ReaderInput } from './types'
import type { Listing } from './zip'
import { inWorker } from './workers'

type FlatReader = new (ready: () => void) => {
  open: (file: Pick<Blob, 'arrayBuffer'>, ready: () => void) => void
  listFiles: () => { path: string; type: string; size: number }[]
}

// Use the published worker's flat directory API. Path components from
// untrusted archives are display strings, never object keys or output paths.
export async function listArchive({ source, compact, signal }: ReaderInput): Promise<Listing[]> {
  if (source.size > (compact ? 3 : 32) * MiB) throw Error('Limit')
  const input = await source.read(0, source.size, signal)
  // A blob worker has no sibling files. Resolve the packaged wasm locally,
  // including the data URL used by the single-file, offline build.
  const wasm = new URL(wasmURL, location.href).href
  const js = workerText.replace('new URL("libarchive.wasm",import.meta.url).href', () => JSON.stringify(wasm))
  if (js === workerText) throw Error('Worker asset')
  const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }))
  try {
    const worker = new Worker(url, { type: 'module' })
    return await inWorker(worker, signal, async () => {
      const Reader = wrap<FlatReader>(worker)
      let ready!: () => void
      const started = new Promise<void>((resolve) => (ready = resolve))
      const client = await new Reader(proxy(() => ready()))
      await started
      // Local WebKit pages cannot always read a File cloned into a
      // blob worker. Give the decoder just its arrayBuffer method and
      // transfer a private copy so cached source ranges stay readable.
      const file = proxy({
        async arrayBuffer() {
          signal.throwIfAborted()
          const bytes = input.slice().buffer
          return transfer(bytes, [bytes])
        },
      })
      await new Promise<void>((resolve, reject) => {
        client
          .open(
            file,
            proxy(() => resolve()),
          )
          .catch(reject)
      })
      const list = await client.listFiles()
      if (!list.length || list.length > 25000) throw Error('Archive')
      return list.map((e) => ({
        name: String(e.path).slice(0, 2048),
        size: Math.max(0, Number(e.size) || 0),
        folder: e.type === 'DIR',
      }))
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}
