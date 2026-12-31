import { useEffect, useRef, useState } from 'react'
import type { Device } from '../model'
import { DeviceArt } from '../Art'
import { fetchWallpaper } from './api'
import {
  cachedWallpaper,
  cacheWallpaper,
  recentWallpaper,
  thumbnailUrl,
  wallpaperGrace,
} from './wallpaperCache'

type IconDevice = Pick<Device, 'machine'> &
  Partial<Pick<Device, 'id' | 'online'>> & { skipWallpaper?: boolean }
type Listener = (url: string) => void

// One short-lived subscription per visible device. The thumbnail never goes in
// the saved device list, localStorage, the address bar or the file cache.
const screens = new Map<string, ReturnType<typeof watch>>()
function watch(id: string) {
  const listeners = new Set<Listener>()
  const cached = cachedWallpaper(id)
  let checked = cached?.checked || 0
  let tag = cached?.tag || ''
  let url = cached?.url || ''
  let current = recentWallpaper(id)
  let pending: AbortController | undefined
  let timer: number | undefined
  const interval = id === 'host' ? 5000 : 12000
  function display(next: string, version = '') {
    checked = Date.now()
    tag = version
    url = next
    cacheWallpaper(id, tag, url)
    if (current === next) return
    current = next
    listeners.forEach((notify) => notify(next))
  }
  function stop() {
    clearTimeout(timer)
    pending?.abort()
    pending = undefined
  }
  async function check() {
    if (document.hidden || !listeners.size || pending) return
    clearTimeout(timer)
    const remaining = checked + interval - Date.now()
    if (remaining > 0 && remaining <= interval) {
      timer = window.setTimeout(check, remaining)
      return
    }
    const ctrl = new AbortController()
    pending = ctrl
    const timeout = setTimeout(() => ctrl.abort(), 7500)
    try {
      const result = await fetchWallpaper(id, tag, ctrl.signal)
      if (pending !== ctrl) return
      if (result === null) return display('')
      const unchanged = !result || (tag && result.tag === tag)
      const next = unchanged ? url : await thumbnailUrl(result.blob)
      if (next && current !== next) {
        const image = new Image()
        image.src = next
        try {
          await image.decode()
        } catch {
          if (pending === ctrl) display('')
          return
        }
      }
      if (pending === ctrl && !ctrl.signal.aborted) display(next, result?.tag ?? tag)
    } catch {
      // A short network interruption need not flash the default artwork.
      if (pending === ctrl && Date.now() - checked > wallpaperGrace) display('')
    } finally {
      clearTimeout(timeout)
      if (pending === ctrl) {
        pending = undefined
        timer = window.setTimeout(check, interval)
      }
    }
  }
  function wake() {
    if (document.hidden) stop()
    else void check()
  }
  return {
    refresh(clear: boolean) {
      stop()
      if (clear) display('')
      else checked = 0
      void check()
    },
    subscribe(notify: Listener) {
      listeners.add(notify)
      notify(current)
      if (listeners.size === 1) {
        document.addEventListener('visibilitychange', wake)
        window.addEventListener('online', wake)
        void check()
      }
      return () => {
        listeners.delete(notify)
        if (listeners.size) return
        stop()
        document.removeEventListener('visibilitychange', wake)
        window.removeEventListener('online', wake)
        screens.delete(id)
      }
    },
  }
}

export function forgetWallpaper(id: string) {
  const screen = screens.get(id)
  if (screen) screen.refresh(true)
  else cacheWallpaper(id, '', '')
}

export function refreshWallpaper(clear: boolean) {
  if (clear) return forgetWallpaper('host')
  const screen = screens.get('host')
  if (screen) screen.refresh(false)
  else {
    const cached = cachedWallpaper('host')
    if (cached) cached.checked = 0
  }
}

export function DeviceIcon({ device }: { device: IconDevice }) {
  const { machine, id = 'host', online } = device
  const art = useRef<SVGSVGElement>(null)
  const enabled =
    !device.skipWallpaper && machine !== 'nas' && machine !== 'mini' && (id === 'host' || online)
  const [screen, set] = useState<{ id: string; url: string } | undefined>(() => {
    if (enabled) return { id, url: recentWallpaper(id) }
  })
  useEffect(() => {
    if (!enabled || !art.current) {
      set(undefined)
      return
    }
    function subscribe() {
      const resource = screens.get(id) ?? watch(id)
      screens.set(id, resource)
      return resource.subscribe((url) => set({ id, url }))
    }
    if (!window.IntersectionObserver) return subscribe()
    // Don't queue a network request for every saved computer on a long list.
    let unsubscribe: (() => void) | undefined
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) unsubscribe ??= subscribe()
      else if (unsubscribe) {
        unsubscribe()
        unsubscribe = undefined
        set(undefined)
      }
    })
    observer.observe(art.current)
    return () => {
      observer.disconnect()
      unsubscribe?.()
    }
  }, [enabled, id])
  return (
    <DeviceArt
      ref={art}
      machine={machine}
      wallpaper={enabled && screen?.id === id ? screen.url : undefined}
    />
  )
}
