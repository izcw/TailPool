import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

type Spot = {
  route: string
  query: string
  top: number
  anchor?: { id: string; name: string; y: number; centered?: boolean }
}

// A position belongs to this device and this tab. Do not persist file names,
// search terms or scroll offsets to disk or include them in copied links.
export function useBrowseMemory(
  scroll: RefObject<HTMLDivElement | null>,
  route: string,
  query: string,
  ready: boolean,
) {
  const currentFile = useRef('')
  useEffect(() => {
    const el = scroll.current
    function opening(e: MouseEvent) {
      if (e.defaultPrevented || !(e.target instanceof Element)) return
      const row = e.target.closest('.open-item')?.closest<HTMLElement>('.file-row')
      if (row?.dataset.row) currentFile.current = row.dataset.row
    }
    el?.addEventListener('click', opening)
    return () => el?.removeEventListener('click', opening)
  }, [scroll])

  const visits = useRef(new Map<string, Spot>())
  const pending = useRef<Spot | undefined>(undefined)
  const shortcut = useRef<{ from: string; to: string } | undefined>(undefined)
  // The Devices tab can show either the device picker or a folder. Record
  // that distinction even if a user switches tabs before a listing finishes.
  const devicePage = useRef('devices')
  function mobileTarget(tab: string) {
    if (
      tab !== 'devices' ||
      route === 'devices' ||
      route.startsWith('device/') ||
      route === 'files' ||
      route.startsWith('files/')
    )
      return tab
    return devicePage.current
  }

  function snapshot(includeTop = false): Spot {
    const el = scroll.current
    const spot: Spot = { route, query, top: el?.scrollTop ?? 0 }
    if (!el || (!includeTop && !spot.top)) return spot
    // Anchor the visible row instead of assuming it is still at the same
    // pixel after inserting earlier pages or refreshing a changed directory.
    const top = el.getBoundingClientRect().top
    const heading = el.querySelector<HTMLElement>('.content > .section-heading:first-child')
    const usable = heading ? Math.max(top, heading.getBoundingClientRect().bottom) : top
    for (const row of el.querySelectorAll<HTMLElement>('.file-row[data-row]')) {
      const rect = row.getBoundingClientRect()
      if (rect.bottom <= usable || !rect.height) continue
      const name = row.querySelector('.open-item')?.getAttribute('aria-label')
      if (name && row.dataset.row) spot.anchor = { id: row.dataset.row, name, y: rect.top - top }
      break
    }
    return spot
  }

  // A grid row can represent many list rows. Favor the file the user
  // just opened, then the last anchor or the file nearest the center.
  function reflow() {
    const el = scroll.current
    if (!ready || !el) return
    const frame = el.getBoundingClientRect()
    const center = (frame.top + frame.bottom) / 2
    const centerX = (frame.left + frame.right) / 2
    let nearest: HTMLElement | undefined
    let best = Infinity
    for (const row of el.querySelectorAll<HTMLElement>('.file-row[data-row]')) {
      const rect = row.getBoundingClientRect()
      if (rect.bottom <= frame.top) continue
      if (rect.top >= frame.bottom) break
      if (row.dataset.row === currentFile.current) {
        nearest = row
        break
      }
      if (!el.scrollTop) continue
      const distance =
        Math.abs((rect.top + rect.bottom) / 2 - center) +
        Math.abs((rect.left + rect.right) / 2 - centerX) * 0.01
      if (distance < best) {
        nearest = row
        best = distance
      }
    }
    if (!nearest?.dataset.row) return
    currentFile.current = nearest.dataset.row
    pending.current = {
      route,
      query,
      top: el.scrollTop,
      anchor: { id: currentFile.current, name: '', y: center - frame.top, centered: true },
    }
  }
  function leave(target: string, revisit: boolean) {
    currentFile.current = ''
    if (route === 'devices' || route.startsWith('device/')) devicePage.current = 'devices'
    if (route === 'files' || route.startsWith('files/')) devicePage.current = route
    if (ready) {
      const map = visits.current
      map.delete(route)
      map.set(route, snapshot())
      if (map.size > 40) map.delete(map.keys().next().value!)
    }
    pending.current = revisit ? visits.current.get(target) : undefined
    if (!revisit && target === shortcut.current?.to) shortcut.current = undefined
    return pending.current?.query ?? ''
  }

  function rememberOrigin(target: string) {
    shortcut.current = { from: route, to: target }
  }
  function parent(fallback: string) {
    return shortcut.current?.to === route ? shortcut.current.from : fallback
  }
  function retain(includeTop = false) {
    if (ready) pending.current = snapshot(includeTop)
  }
  function locate(refresh = false) {
    const saved = pending.current
    return saved?.route === route && saved.query === query
      ? saved.anchor?.name
      : refresh && ready
        ? snapshot().anchor?.name
        : undefined
  }
  function reset() {
    visits.current.clear()
    devicePage.current = 'devices'
    shortcut.current = undefined
    pending.current = undefined
  }

  useLayoutEffect(() => {
    const el = scroll.current
    const spot = pending.current
    if (!el || !spot || !ready) return
    pending.current = undefined
    if (spot.route !== route || spot.query !== query) return
    const anchor = spot.anchor
    if (anchor) {
      for (const row of el.querySelectorAll<HTMLElement>('.file-row[data-row]')) {
        if (row.dataset.row !== anchor.id) continue
        const rect = row.getBoundingClientRect()
        const point = rect.top + (anchor.centered ? rect.height / 2 : 0)
        el.scrollTop += point - el.getBoundingClientRect().top - anchor.y
        return
      }
    }
    el.scrollTop = spot.top
  })
  return { leave, mobileTarget, rememberOrigin, parent, retain, reflow, locate, reset }
}
