import { useEffect, useState, type RefObject } from 'react'
import { visibilityWatcher } from './visibility'
import type { FileItem } from './model'

export type FolderReader = (id: string, signal: AbortSignal) => Promise<FileItem[]>
export type FolderContents = Map<string, FileItem[]> | FolderReader

// Keep directory probes off the critical path for file lists and thumbnails.
// Scrolling past a folder removes its pending work before it reaches the server.
const watchFolder = visibilityWatcher('0px')
const waiting = new Set<() => void>()
let running = 0
function drain() {
  while (running < 2 && waiting.size) {
    const next = waiting.values().next().value!
    waiting.delete(next)
    next()
  }
}

export function useFolderFiles(
  icon: RefObject<HTMLSpanElement | null>,
  source?: FolderContents,
  id?: string,
  changed?: number,
) {
  const [result, show] = useState<{ source: FolderReader; id: string; files: FileItem[] }>()
  useEffect(() => {
    const node = icon.current
    if (!node || !id || typeof source !== 'function') return
    const controller = new AbortController()
    let disposed = false
    const share = node.closest('.files.shares') !== null
    let delay: number | undefined
    let spinner: number | undefined
    const finish = () => {
      window.clearTimeout(spinner)
      if (share) delete node.dataset.reading
    }
    const start = () => {
      stop?.()
      running++
      if (share)
        spinner = window.setTimeout(() => {
          node.dataset.reading = ''
        }, 220)
      // A full document navigation need not unmount the React tree. Stop
      // optional reads before WebKit tears down the page's network context.
      const cancelRead = () => controller.abort()
      window.addEventListener('pagehide', cancelRead, { once: true })
      const timer = window.setTimeout(cancelRead, 6000)
      source(id, controller.signal)
        .then((files) => {
          if (!controller.signal.aborted) show({ source, id, files })
        })
        .catch(() => {
          // An inaccessible folder still has a usable closed icon.
          if (!controller.signal.aborted) show({ source, id, files: [] })
        })
        .finally(() => {
          clearTimeout(timer)
          window.removeEventListener('pagehide', cancelRead)
          if (!disposed) finish()
          running--
          drain()
        })
    }
    const cancel = () => {
      clearTimeout(delay)
      waiting.delete(start)
    }
    const enqueue = () => {
      cancel()
      delay = window.setTimeout(
        () => {
          waiting.add(start)
          drain()
        },
        share ? 0 : 110,
      )
    }
    const stop = watchFolder(node, (visible) => {
      if (visible) enqueue()
      else cancel()
    })
    return () => {
      disposed = true
      finish()
      stop?.()
      controller.abort()
      cancel()
    }
  }, [source, id, changed, icon])
  if (!source || !id) return []
  if (typeof source !== 'function') return source.get(id) || []
  return result?.id === id && result.source === source ? result.files : []
}
