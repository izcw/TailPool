import {
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointer,
  type MouseEvent as ReactMouse,
  type KeyboardEvent as ReactKey,
} from 'react'
import { flushSync } from 'react-dom'
import type { Device } from './model'
import type { DeviceActions } from './Views'

// Moving search results should leave all other slots in place.
export function moveVisible<T extends Device>(devices: T[], ids: string[]): T[] {
  const byID = new Map(devices.map((d) => [d.id, d]))
  const moved = new Set(ids)
  if (moved.size !== ids.length || ids.some((id) => !byID.has(id))) return devices
  let i = 0
  return devices.map((d) => (moved.has(d.id) ? byID.get(ids[i++])! : d))
}

const shift = <T>(values: T[], from: number, to: number) => {
  const result = values.slice()
  result.splice(to, 0, ...result.splice(from, 1))
  return result
}

const slotRows = (group: HTMLElement) =>
  Array.from(group.querySelectorAll<HTMLElement>(':scope > .device-item'))
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
const releaseID = 'device-release'

// Keep the actual rows under the pointer. Translate siblings between their
// original slots while dragging, then commit exactly once on release.
export function useDeviceReorder(devices: Device[], actions: DeviceActions) {
  const finish = useRef<((commit: boolean) => void) | undefined>(undefined)
  const suppressClick = useRef(false)
  const latest = useRef(actions)
  useLayoutEffect(() => {
    latest.current = actions
  })
  const signature = JSON.stringify(devices.map((d) => d.id))
  useLayoutEffect(() => () => finish.current?.(false), [signature])
  const enabled = devices.length > 1
  function down(ev: ReactPointer<HTMLDivElement>) {
    if (!ev.isPrimary) {
      finish.current?.(false)
      return
    }
    suppressClick.current = false
    if (!enabled || ev.button !== 0 || ev.ctrlKey) return
    const button = (ev.target as Element).closest<HTMLElement>('.device-hit')
    const item = button?.closest<HTMLElement>('.device-item')
    if (!button || !item || item.classList.contains('swiped')) return
    const hit = button,
      picked = item
    const group = ev.currentTarget
    const rows = slotRows(group)
    const from = rows.indexOf(picked)
    if (from < 0) return
    const device = devices[from]
    const scroll = group.closest<HTMLElement>('.side-scroll,.browse-scroll')
    const touch = ev.pointerType !== 'mouse'
    const { clientX: x, clientY: y, pointerId } = ev
    let armed = false,
      moving = false,
      frame = 0,
      timer = 0,
      to = from
    let px = x,
      py = y,
      originScroll = scroll?.scrollTop || 0
    let slots: DOMRect[] = []
    const ctrl = new AbortController()
    const capture = { capture: true, signal: ctrl.signal }
    function arm() {
      if (armed) return
      armed = true
      suppressClick.current = true
      for (const r of rows) for (const a of r.getAnimations()) if (a.id === releaseID) a.cancel()
      slots = rows.map((r) => r.getBoundingClientRect())
      originScroll = scroll?.scrollTop || 0
      group.dataset.reordering = ''
      picked.dataset.lifted = ''
      if (hit.hasPointerCapture(pointerId) || ev.nativeEvent.isTrusted) {
        try {
          hit.setPointerCapture(pointerId)
        } catch {
          /* the pointer may have just ended */
        }
      }
    }
    function draw() {
      const origin = slots[from]
      const dx = clamp(
        px - x,
        Math.min(...slots.map((r) => r.left)) - origin.left,
        Math.max(...slots.map((r) => r.left)) - origin.left,
      )
      const dy = clamp(
        py - y + (scroll?.scrollTop || 0) - originScroll,
        slots[0].top - origin.top,
        slots.at(-1)!.top - origin.top,
      )
      picked.style.translate = `${dx}px ${dy}px`
      let best = Infinity,
        next = to
      for (const [i, slot] of slots.entries()) {
        const distance = Math.hypot(origin.left + dx - slot.left, origin.top + dy - slot.top)
        if (distance < best) {
          best = distance
          next = i
        }
      }
      if (to === next) return
      to = next
      const order = shift(rows, from, to)
      for (const [i, row] of order.entries()) {
        if (row === picked) continue
        const old = slots[rows.indexOf(row)]
        row.style.translate = `${slots[i].left - old.left}px ${slots[i].top - old.top}px`
      }
    }
    function edgeScroll() {
      frame = 0
      if (!scroll || scroll.scrollHeight <= scroll.clientHeight) return
      const rect = scroll.getBoundingClientRect()
      const zone = Math.min(50, rect.height / 4)
      const speed = clamp(
        Math.min(0, py - rect.top - zone) + Math.max(0, py - rect.bottom + zone),
        -zone,
        zone,
      )
      if (!speed) return
      const before = scroll.scrollTop
      scroll.scrollTop += Math.sign(speed) * Math.ceil(Math.abs(speed) * 0.22)
      if (before === scroll.scrollTop) return
      draw()
      frame = requestAnimationFrame(edgeScroll)
    }
    function move(event: PointerEvent) {
      if (event.pointerId !== pointerId) return
      px = event.clientX
      py = event.clientY
      // Match the row's swipe slop before a hold. Once the menu is open
      // allow some finger jitter before taking over for sorting.
      if (!moving && touch && !armed && Math.max(Math.abs(px - x), Math.abs(py - y)) < 7) return
      if (!moving && Math.hypot(px - x, py - y) < (touch && armed ? 12 : 5)) return
      if (!armed && touch) {
        // A scroll or a swipe that started before the hold owns this gesture.
        end(false)
        return
      }
      if (touch && !moving) latest.current.dismissMenu()
      arm()
      moving = true
      event.preventDefault()
      event.stopPropagation()
      draw()
      if (!frame) frame = requestAnimationFrame(edgeScroll)
    }
    function end(commit: boolean) {
      ctrl.abort()
      finish.current = undefined
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      if (!armed) return
      const before = rows.map((r) => r.getBoundingClientRect())
      delete group.dataset.reordering
      delete picked.dataset.lifted
      for (const r of rows) r.style.removeProperty('translate')
      if (hit.hasPointerCapture(pointerId)) hit.releasePointerCapture(pointerId)
      if (!moving) {
        if (!commit && touch) latest.current.dismissMenu()
        return
      }
      if (commit && from !== to) {
        const ids = shift(devices, from, to).map((d) => d.id)
        flushSync(() => latest.current.reorder(ids))
      }
      if (!group.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      // Finish each in-flight transition from its actual screen position.
      rows.forEach((r, i) => {
        const rect = r.getBoundingClientRect()
        const dx = before[i].x - rect.x,
          dy = before[i].y - rect.y
        if (Math.abs(dx) + Math.abs(dy) < 1) return
        r.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], {
          id: releaseID,
          duration: 195,
          easing: 'cubic-bezier(.2,.76,.28,1)',
        })
      })
    }
    finish.current = end
    if (touch)
      timer = window.setTimeout(() => {
        arm()
        latest.current.menu(device, { x, y, source: picked }, true)
      }, 390)
    window.addEventListener('pointermove', move, capture)
    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId === pointerId) end(true)
      },
      capture,
    )
    window.addEventListener(
      'pointercancel',
      (e) => {
        if (e.pointerId === pointerId) end(false)
      },
      capture,
    )
    window.addEventListener('pointerdown', () => end(false), capture)
    window.addEventListener(
      'touchmove',
      (e) => {
        if (armed && e.cancelable) e.preventDefault()
      },
      { ...capture, passive: false },
    )
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') end(false)
      },
      capture,
    )
    // Focusing the floating menu blurs a previously focused control. Only
    // leaving the window should cancel the held pointer.
    window.addEventListener('blur', () => end(false), { signal: ctrl.signal })
    window.addEventListener('resize', () => end(false), capture)
  }
  function key(e: ReactKey<HTMLDivElement>) {
    if (!enabled || !e.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
    const row = (e.target as HTMLElement).closest<HTMLElement>('.device-item')
    if (!row) return
    e.preventDefault()
    const rows = slotRows(e.currentTarget)
    const from = rows.indexOf(row)
    const cols = rows.filter((r) => r.offsetTop === rows[0].offsetTop).length
    const by = /Up|Down/.test(e.key) ? cols : 1
    const to = clamp(from + (/Up|Left/.test(e.key) ? -by : by), 0, rows.length - 1)
    if (from !== to) {
      flushSync(() => actions.reorder(shift(devices, from, to).map((d) => d.id)))
      row.querySelector<HTMLButtonElement>('.device-hit')?.focus()
    }
  }
  function cancelClick(e: ReactMouse<HTMLDivElement>) {
    if (!suppressClick.current || !e.detail) return
    suppressClick.current = false
    e.preventDefault()
    e.stopPropagation()
  }
  return {
    onPointerDownCapture: down,
    onClickCapture: cancelClick,
    onKeyDown: key,
    onContextMenuCapture: (e: ReactMouse<HTMLDivElement>) => {
      if (finish.current || suppressClick.current) {
        e.preventDefault()
        e.stopPropagation()
      }
    },
  }
}
