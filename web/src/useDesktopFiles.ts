import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { FileItem } from './model'
import { useMarquee } from './useMarquee'

type Options<T> = {
  scroll: RefObject<HTMLDivElement | null>
  scope: string | undefined
  narrow: boolean
  heldRow?: HTMLElement
  closeMenu: () => void
  canDrag: (items: T[]) => boolean
  previewPane: boolean
  items: T[]
  selected: string[] | null
  select: (ids: string[] | null) => void
  rename?: (items: T[]) => void
  open: (item: T) => void
  copy: (items: T[]) => void
  cut: (items: T[]) => boolean
  cancelCut?: () => void
  paste?: () => void
  remove?: (items: T[]) => void
  move?: (items: T[], target: T) => void
  canMove?: (items: T[], target: T) => boolean
}

export function useDesktopFiles<T extends FileItem>({
  scroll,
  scope,
  narrow,
  heldRow,
  closeMenu,
  canDrag,
  previewPane,
  items,
  selected,
  select,
  open,
  rename,
  copy,
  cut,
  cancelCut,
  paste,
  remove,
  move,
  canMove,
}: Options<T>) {
  const [highlight, mark] = useState('')
  const anchor = useRef('')
  const enabled = !narrow && scope !== undefined
  const paneVisible = enabled && previewPane
  const id = enabled && !selected ? highlight : ''
  const picked = id ? items.find((i) => i.id === id) : undefined
  const item = paneVisible
    ? selected?.length === 1
      ? items.find((i) => i.id === selected[0])
      : picked
    : undefined
  useLayoutEffect(() => {
    mark('')
    anchor.current = ''
  }, [scope, enabled])
  useEffect(() => {
    if (highlight && !picked) mark('')
  }, [highlight, !!picked])
  useLayoutEffect(() => {
    // Only toggling the pane changes the grid width. Keep the selected
    // tile in view without moving the list on subsequent single clicks.
    const el = scroll.current?.querySelector<HTMLElement>('.is-inspected')
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [paneVisible, scroll])
  function commit(ids: string[]) {
    mark('')
    anchor.current = ids.at(-1) || ''
    select(ids.length ? ids : null)
  }
  const prior = selected ?? (picked ? [picked.id] : [])
  useMarquee(scroll, scope, prior, commit, { narrow, heldRow, closeMenu }, (id) => {
    if (!move || !canMove) return
    const source = new Set(selected?.includes(id) ? selected : [id])
    const moving = items.filter((item) => source.has(item.id))
    if (!moving.length || !canDrag(moving)) return
    const targets = new Map(
      items.filter((item) => item.folder && !source.has(item.id)).map((item) => [item.id, item]),
    )
    return {
      count: moving.length,
      accepts: (id) => {
        const target = targets.get(id)
        return !!target && canMove(moving, target)
      },
      drop: (id) => {
        const folder = targets.get(id)
        if (!folder || !canMove(moving, folder)) return
        commit([])
        move(moving, folder)
      },
    }
  })
  const key = useEffectEvent((e: KeyboardEvent) => {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]')) ||
      document.querySelector(
        'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]',
      )
    )
      return
    if (e.key === 'Escape' && (cancelCut || selected || picked)) {
      e.preventDefault()
      cancelCut?.()
      commit([])
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && items.length) {
      if (window.getSelection()?.toString()) return
      e.preventDefault()
      commit(items.map((i) => i.id))
    } else if (
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      ['c', 'x'].includes(e.key.toLowerCase()) &&
      prior.length
    ) {
      if (window.getSelection()?.toString()) return
      const chosen = new Set(prior)
      const files = items.filter((i) => chosen.has(i.id))
      if (!files.length) return
      if (e.key.toLowerCase() === 'x') {
        e.preventDefault()
        if (!e.repeat && cut(files)) commit([])
      } else if (!files.some((i) => i.folder)) {
        e.preventDefault()
        copy(files)
      }
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v' && paste) {
      e.preventDefault()
      if (!e.repeat) paste()
    } else if (e.key === 'F2' && rename && prior.length && !e.repeat) {
      e.preventDefault()
      rename(items.filter((i) => prior.includes(i.id)))
    } else if (
      (e.code === 'Space' || e.key === 'Enter') &&
      prior.length === 1 &&
      !e.repeat &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      (!(e.target instanceof Element) || !e.target.closest('button:not(.open-item),a'))
    ) {
      const item = items.find((i) => i.id === prior[0])
      if (item && (!item.folder || e.key === 'Enter')) {
        e.preventDefault()
        open(item)
      }
    } else if (e.key === 'Delete' && remove && prior.length) {
      e.preventDefault()
      const ids = new Set(prior)
      remove(items.filter((i) => ids.has(i.id)))
    }
  })
  useEffect(() => {
    if (!enabled) return
    const handle = (e: KeyboardEvent) => key(e)
    window.addEventListener('keydown', handle, true)
    return () => window.removeEventListener('keydown', handle, true)
  }, [scope, enabled])
  return {
    item,
    paneVisible,
    actions: !enabled
      ? {}
      : {
          inspected: picked?.id,
          inspect: (i: FileItem) => {
            mark(i.id)
            anchor.current = i.id
          },
          open: (i: FileItem) => {
            open(i as T)
          },
          select: (i: FileItem, range?: boolean) => {
            const from = items.findIndex((row) => row.id === anchor.current)
            const to = items.findIndex((row) => row.id === i.id)
            if (range && from >= 0 && to >= 0) {
              const start = anchor.current
              commit(items.slice(Math.min(from, to), Math.max(from, to) + 1).map((row) => row.id))
              anchor.current = start
            } else {
              commit(prior.includes(i.id) ? prior.filter((v) => v !== i.id) : [...prior, i.id])
              anchor.current = i.id
            }
          },
        },
  }
}
