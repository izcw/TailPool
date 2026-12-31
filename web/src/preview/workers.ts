import type { ReaderInput, Publication, Page } from './types'
import type { SheetResult } from './workbook.worker'
import { MiB } from './source'
import type { Zip } from './zip'

// Hard stop for slow/corrupt legacy inputs; changing the selected item also
// terminates its decoder. Do not retain the worker or any file after closing.
export async function inWorker<T>(worker: Worker, signal: AbortSignal, run: () => Promise<T>, ms = 9500) {
  let timeout: number | undefined
  let onAbort: () => void = () => {}
  try {
    signal.throwIfAborted()
    return await Promise.race([
      new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        worker.onerror = (e) => {
          e.preventDefault()
          reject(Error('Decoder failed'))
        }
        worker.onmessageerror = () => reject(Error('Decode failed'))
        timeout = window.setTimeout(() => reject(Error('Timeout')), ms)
      }),
      run(),
    ])
  } finally {
    window.clearTimeout(timeout)
    signal.removeEventListener('abort', onAbort)
    worker.terminate()
  }
}

export async function spreadsheet(input: ReaderInput, zip?: Zip): Promise<Publication> {
  const { signal, compact, source, suffix } = input
  const limit = (compact ? 3 : 20) * MiB
  if (
    source.size > limit ||
    (zip &&
      (zip.expanded > limit * 3 ||
        zip.entries.length > 4000 ||
        zip.entries.some((e) => !e.folder && ![0, 8].includes(e.method))))
  )
    throw Error('Limit')
  const [{ default: WorkerClass }, data] = await Promise.all([
    import('./workbook.worker?worker&inline'),
    source.read(0, source.size, signal),
  ])
  async function load(index: number, stop: AbortSignal) {
    stop.throwIfAborted()
    const worker = new WorkerClass()
    return inWorker<SheetResult>(
      worker,
      stop,
      () =>
        new Promise<SheetResult>((resolve, reject) => {
          worker.onmessage = ({ data }: MessageEvent<SheetResult>) => {
            if (data?.page) resolve(data)
            else reject(Error(data?.locked ? 'Encrypted' : 'Cannot read spreadsheet'))
          }
          const buffer = data.slice().buffer
          worker.postMessage({ data: buffer, index, compact, suffix }, [buffer])
        }),
    )
  }
  const { page, labels } = await load(0, signal)
  const result: Publication = { first: page }
  if (labels) {
    result.details = { sheets: labels.length }
    if (labels.length > 1)
      result.pages = {
        mode: 'sheets',
        labels,
        load: async (index, stop): Promise<Page> => (await load(index, stop)).page,
      }
  }
  return result
}
