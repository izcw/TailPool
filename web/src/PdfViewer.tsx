import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { IconButton, useT } from './controls'
import type { FileItem } from './model'
import { content } from './storage'
import { fileSource, MiB } from './preview/source'

// Render only one page at a time. Safari on iOS has a limited canvas memory budget.
export function PdfViewer({
  item,
  compact = false,
  onFailure,
  inspect,
}: {
  item: FileItem
  compact?: boolean
  onFailure: (broken: boolean) => void
  inspect?: (info: { pages: number; title?: string; author?: string }) => void
}) {
  const t = useT()
  const [pdf, loaded] = useState<PDFDocumentProxy>()
  const [page, turn] = useState(1)
  const [ready, drawn] = useState(false)
  const [zoom, setZoom] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    let pending: PDFDocumentLoadingTask | undefined
    let disposed = false
    async function load() {
      const engine = await import('pdfjs-dist')
      if (disposed) return
      const signal = ctrl.signal
      const size = item.blob?.size ?? item.size ?? 0
      if (size > (compact ? 128 : 256) * MiB) throw Error('PDF limit')
      const chunk = 256 * 1024
      // PDF.js can transfer buffers to its worker. Keep the source cache
      // intact and fetch only the ranges required for the selected page.
      async function input() {
        if (!(item.remote || item.blob) || size <= MiB) {
          return { data: await (await content(item, signal)).arrayBuffer() }
        }
        const file = fileSource(item)
        const first = await file.read(0, chunk, signal)
        class Pages extends engine.PDFDataRangeTransport {
          requestDataRange(begin: number, end: number) {
            void file
              .read(begin, end - begin, signal)
              .then((bytes) => {
                if (!disposed) this.onDataRange(begin, bytes.slice())
              })
              .catch(() => {
                if (!disposed) onFailure(true)
              })
          }
          abort() {
            ctrl.abort()
          }
        }
        return {
          range: new Pages(size, first.slice(), true),
          rangeChunkSize: chunk,
          disableAutoFetch: true,
          disableStream: true,
        }
      }
      const source = await input()
      // A file:// origin cannot reliably create a module Worker. PDF.js supports
      // using its worker module on the main thread in this single-file preview.
      if (import.meta.env.MODE === 'portable') await import(/* @vite-ignore */ workerUrl)
      if (disposed) return
      engine.GlobalWorkerOptions.workerSrc = workerUrl
      const assets = new URL('/pdf/', location.href).href
      const resources =
        import.meta.env.MODE === 'portable'
          ? {}
          : {
              cMapPacked: true,
              cMapUrl: assets + 'cmaps/',
              standardFontDataUrl: assets + 'standard_fonts/',
              wasmUrl: assets + 'wasm/',
            }
      pending = engine.getDocument({
        ...source,
        ...resources,
        useSystemFonts: true,
        maxImageSize: compact ? 12_000_000 : 48_000_000,
      })
      const doc = await pending.promise
      if (!disposed) loaded(doc)
    }
    load().catch(() => {
      if (!disposed) onFailure(true)
    })
    return () => {
      disposed = true
      ctrl.abort()
      void pending?.destroy().catch(() => {})
    }
  }, [item.id, item.remote, item.blob, item.sample, item.changed, item.size, compact, onFailure])
  useEffect(() => {
    if (!pdf || !inspect) return
    let live = true
    inspect({ pages: pdf.numPages })
    void pdf
      .getMetadata()
      .then(({ info }) => {
        const { Title, Author } = info as { Title?: unknown; Author?: unknown }
        if (live)
          inspect({
            pages: pdf.numPages,
            title: typeof Title === 'string' ? Title.slice(0, 180) : undefined,
            author: typeof Author === 'string' ? Author.slice(0, 180) : undefined,
          })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [pdf, inspect])
  useEffect(() => {
    if (!pdf) return
    let disposed = false
    let paint: RenderTask | undefined
    const surface = canvas.current!
    drawn(false)
    frame.current?.scrollTo(0, 0)
    async function render(doc: PDFDocumentProxy) {
      const current = await doc.getPage(page)
      if (disposed) return
      const original = current.getViewport({ scale: 1 })
      const longest = Math.max(original.height, original.width)
      const viewport = current.getViewport({
        scale: Math.min((compact ? 480 : 2100) / longest, (compact ? 480 : 1580) / original.width),
      })
      surface.width = Math.ceil(viewport.width)
      surface.height = Math.ceil(viewport.height)
      paint = current.render({ canvas: surface, viewport })
      await paint.promise
      if (!disposed) drawn(true)
      current.cleanup()
    }
    render(pdf).catch(() => {
      if (!disposed) onFailure(true)
    })
    return () => {
      disposed = true
      paint?.cancel()
      surface.width = surface.height = 0
    }
  }, [pdf, page, compact, onFailure])
  return (
    <div className="pdf-preview">
      <div className="pdf-page" ref={frame} aria-busy={!ready}>
        <canvas ref={canvas} aria-label={item.name} className={zoom ? 'zoomed' : ''} hidden={!ready} />
      </div>
      {!ready && <div className="pdf-loading" role="status" aria-label={t('正在打开', 'Opening')} />}
      {!compact && ready && pdf && (
        <div className="pdf-actions glass">
          {pdf.numPages > 1 && (
            <>
              <IconButton
                size={17}
                icon={ChevronLeft}
                label={t('上一页', 'Previous page')}
                onClick={() => turn((p) => p - 1)}
                disabled={page === 1}
              />
              <span>
                {page} / {pdf.numPages}
              </span>
              <IconButton
                size={17}
                icon={ChevronRight}
                label={t('下一页', 'Next page')}
                onClick={() => turn((p) => p + 1)}
                disabled={page >= pdf.numPages}
              />
            </>
          )}
          <IconButton
            size={17}
            icon={zoom ? ZoomOut : ZoomIn}
            label={zoom ? t('适应页面', 'Fit page') : t('放大', 'Zoom in')}
            onClick={() => {
              setZoom(!zoom)
              frame.current?.scrollTo(0, 0)
            }}
          />
        </div>
      )}
    </div>
  )
}
