import { useEffect, useEffectEvent, type RefObject } from 'react'

// Lift the actual card, including its thumbnail and text. A fixed layer
// avoids creating a second media element, duplicate SVG IDs or scroll space.
// Scale about the grab point so it stays under the mouse or finger.
function liftFile(row: HTMLElement, x: number, y: number, count: number) {
  const card = row.querySelector<HTMLElement>('.slide-contents')!
  const origin = card.getBoundingClientRect()
  row.style.setProperty('--source-height', row.getBoundingClientRect().height + 'px')
  row.dataset.dragSource = ''
  // A desktop list row can span the entire window. Carry just the file,
  // preserving the relative position where the user pressed.
  const width = row.closest('.list') ? Math.min(origin.width, 306) : origin.width
  const gripX = ((x - origin.left) * width) / origin.width
  const gripY = y - origin.top
  card.style.width = width + 'px'
  card.style.transformOrigin = `${gripX}px ${gripY}px`
  if (count > 1) card.dataset.dragCount = String(count)
  card.classList.add('moving-file')
  document.documentElement.classList.add('dragging-files')
  return {
    position(px: number, py: number) {
      card.style.translate = `${px - gripX}px ${py - gripY}px`
    },
    restore() {
      card.classList.remove('moving-file')
      for (const property of ['width', 'translate', 'transform-origin']) card.style.removeProperty(property)
      row.style.removeProperty('--source-height')
      delete card.dataset.dragCount
      delete row.dataset.dragSource
      document.documentElement.classList.remove('dragging-files')
    },
  }
}

// Keep the geometry stable for the entire drag. Only commit to React once
// on pointerup: the selection toolbar and checkboxes must not move the rows
// underneath the pointer, especially in long, partially rendered folders.
export type FileDrag = { count: number; accepts: (target: string) => boolean; drop: (target: string) => void }
export function useMarquee(
  scroll: RefObject<HTMLDivElement | null>,
  scope: string | undefined,
  selected: string[],
  commit: (ids: string[]) => void,
  { narrow, heldRow, closeMenu }: { narrow: boolean; heldRow?: HTMLElement; closeMenu: () => void },
  dragFrom: (id: string) => FileDrag | undefined,
) {
  const base = useEffectEvent(() => new Set(selected))
  const fileDrag = useEffectEvent(dragFrom)
  const finish = useEffectEvent(commit)
  const held = useEffectEvent((row: HTMLElement) => heldRow === row)
  const dismiss = useEffectEvent(closeMenu)
  useEffect(() => {
    const area = scroll.current
    if (!area || scope === undefined) return
    let dispose: (() => void) | undefined
    let blocked = false
    const block = (e: MouseEvent) => {
      if (!blocked || e.detail === 0) return
      e.preventDefault()
      e.stopImmediatePropagation()
      blocked = false
    }
    const start = (e: PointerEvent) => {
      dispose?.()
      if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return
      blocked = false
      const touch = e.pointerType !== 'mouse'
      if (
        e.target.closest(
          'input,select,textarea,a,.section-heading,.resource-monitor,.device-cards,.selection,dialog,[role=menu],button:not(.open-item)',
        )
      )
        return
      const rect = area.getBoundingClientRect()
      if (e.clientX >= rect.left + area.clientWidth) return
      const modified = e.metaKey || e.ctrlKey
      const fromRow = e.target.closest<HTMLElement>('.files .file-row[data-row]')
      const source =
        !modified &&
        !e.shiftKey &&
        e.target.closest('.open-item') &&
        fromRow &&
        !fromRow.classList.contains('swiped')
          ? fromRow
          : undefined
      if (!source && (touch || narrow)) return
      if (!source && !area.querySelector('.files .file-row')) return
      const initial = modified ? base() : new Set<string>()
      let drag: FileDrag | undefined
      let lifted: ReturnType<typeof liftFile> | undefined
      let over: HTMLElement | undefined
      const x0 = e.clientX,
        y0 = e.clientY + area.scrollTop
      let x = x0,
        y = e.clientY,
        frame = 0
      let box: HTMLDivElement | undefined
      let hit = new Set<string>()
      let bounds: {
        el: HTMLElement
        id: string
        left: number
        top: number
        right: number
        bottom: number
      }[] = []
      function paint(auto: boolean) {
        frame = 0
        if (!area || (!box && !lifted)) return
        const before = area.scrollTop
        const height = rect.height
        const edge = Math.min(42, height / 5)
        const dy =
          y > rect.bottom - edge ? y - rect.bottom + edge : y < rect.top + edge ? y - rect.top - edge : 0
        if (auto && dy) area.scrollTop += Math.sign(dy) * Math.min(21, Math.ceil(Math.abs(dy) * 0.55))
        const st = area.scrollTop
        if (drag && lifted) {
          if (!source?.isConnected) return cancel()
          lifted.position(x, y)
          const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('.file-row[data-row]')
          const next =
            target && area.contains(target) && drag.accepts(target.dataset.row!) ? target : undefined
          if (next !== over) {
            over?.classList.remove('drop-target')
            over = next
            over?.classList.add('drop-target')
          }
          if (auto && before !== st) frame = requestAnimationFrame(() => paint(true))
          return
        }
        if (!box) return
        const x1 = Math.max(rect.left, Math.min(rect.right, x))
        const y1 = Math.max(rect.top, Math.min(rect.bottom, y)) + st
        const left = Math.min(x0, x1),
          right = Math.max(x0, x1)
        const top = Math.min(y0, y1),
          bottom = Math.max(y0, y1)
        const screenTop = Math.max(rect.top, top - st)
        Object.assign(box.style, {
          left: left + 'px',
          top: screenTop + 'px',
          width: Math.max(1, right - left) + 'px',
          height: Math.max(1, Math.min(rect.bottom, bottom - st) - screenTop) + 'px',
        })
        const next = new Set(initial)
        for (const r of bounds) {
          const match =
            initial.has(r.id) || (r.left <= right && r.right >= left && r.top <= bottom && r.bottom >= top)
          if (match) next.add(r.id)
          if (match !== hit.has(r.id)) r.el.classList.toggle('in-box', match)
        }
        hit = next
        if (auto && before !== st) frame = requestAnimationFrame(() => paint(true))
      }
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return
        x = ev.clientX
        y = ev.clientY
        if (!box && !lifted) {
          const distance = Math.hypot(x - x0, y - e.clientY)
          if (touch && source && !held(source)) {
            // Before long press, keep native vertical scroll and row swipe.
            if (distance >= 7) cancel()
            return
          }
          if (distance < (touch ? 14 : 5)) return
          if (source) {
            drag = fileDrag(source.dataset.row!)
            if (!drag || !source.isConnected) return cancel()
            if (touch) dismiss()
            lifted = liftFile(source, x0, e.clientY, drag.count)
            lifted.position(x, y)
            area.classList.add('file-dragging')
          } else {
            const rows = area.querySelectorAll<HTMLElement>('.files .file-row[data-row]')
            const offset = area.scrollTop
            bounds = Array.from(rows, (el) => {
              const { left, right, top, bottom } = el.getBoundingClientRect()
              return { el, id: el.dataset.row!, left, right, top: top + offset, bottom: bottom + offset }
            })
            box = document.createElement('div')
            box.className = 'file-marquee'
            box.setAttribute('aria-hidden', 'true')
            area.append(box)
            area.classList.add('boxing')
          }
          blocked = true
          if (area.hasPointerCapture(e.pointerId) === false && e.buttons) {
            try {
              area.setPointerCapture(e.pointerId)
            } catch {
              /* pointer already released */
            }
          }
        }
        if (lifted) {
          ev.preventDefault()
          ev.stopPropagation()
        }
        if (!frame) frame = requestAnimationFrame(() => paint(true))
      }
      const holdTouch = (event: TouchEvent) => {
        if (event.touches.length > 1) return cancel()
        if (event.cancelable && (lifted || (source && held(source)))) event.preventDefault()
      }
      const cancel = () => {
        cancelAnimationFrame(frame)
        if (box || lifted) {
          lifted?.restore()
          box?.remove()
          for (const r of bounds) if (hit.has(r.id)) r.el.classList.remove('in-box')
          area.classList.remove('boxing', 'file-dragging')
          over?.classList.remove('drop-target')
          if (area.hasPointerCapture(e.pointerId)) area.releasePointerCapture(e.pointerId)
        }
        window.removeEventListener('touchmove', holdTouch, true)
        window.removeEventListener('pointerdown', cancel, true)
        window.removeEventListener('pointermove', move, true)
        window.removeEventListener('pointerup', up, true)
        window.removeEventListener('pointercancel', cancel, true)
        window.removeEventListener('keydown', escape, true)
        window.removeEventListener('blur', cancel)
        window.removeEventListener('resize', cancel)
        dispose = undefined
      }
      const escape = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          if (!box && !lifted) return cancel()
          ev.preventDefault()
          ev.stopImmediatePropagation()
          cancel()
        }
      }
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return
        if (box || lifted) {
          x = ev.clientX
          y = ev.clientY
          cancelAnimationFrame(frame)
          paint(false)
        }
        cancel()
        if (lifted && drag) {
          if (over?.isConnected && source?.isConnected && over.dataset.row) drag.drop(over.dataset.row)
        } else if (box) finish([...hit])
        else if (!fromRow && !modified && !touch) finish([])
      }
      dispose = cancel
      if (touch) window.addEventListener('touchmove', holdTouch, { capture: true, passive: false })
      window.addEventListener('pointerdown', cancel, true)
      window.addEventListener('pointermove', move, true)
      window.addEventListener('pointerup', up, true)
      window.addEventListener('pointercancel', cancel, true)
      window.addEventListener('keydown', escape, true)
      window.addEventListener('blur', cancel)
      window.addEventListener('resize', cancel)
    }
    area.addEventListener('pointerdown', start, true)
    area.addEventListener('click', block, true)
    return () => {
      dispose?.()
      area.removeEventListener('pointerdown', start, true)
      area.removeEventListener('click', block, true)
    }
  }, [scope, scroll, narrow])
}
