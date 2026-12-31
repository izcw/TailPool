import { useEffect, useState, type RefObject } from 'react'
import type { FileItem } from './model'

export type FolderReader = (id: string, signal: AbortSignal) => Promise<FileItem[]>
export type FolderContents = Map<string, FileItem[]> | FolderReader

// Keep directory probes off the critical path for file lists and thumbnails.
// Scrolling past a folder removes its pending work before it reaches the server.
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
    let delay: number | undefined
    const start = () => {
      observer?.disconnect()
      running++
      const timer = window.setTimeout(() => controller.abort(), 6000)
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
      delay = window.setTimeout(() => {
        waiting.add(start)
        drain()
      }, 110)
    }
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            if (controller.signal.aborted) return
            if (entry.isIntersecting) enqueue()
            else cancel()
          })
    if (observer) observer.observe(node)
    else enqueue()
    return () => {
      observer?.disconnect()
      controller.abort()
      cancel()
    }
  }, [source, id, changed, icon])
  if (!source || !id) return []
  if (typeof source !== 'function') return source.get(id) || []
  return result?.id === id && result.source === source ? result.files : []
}
