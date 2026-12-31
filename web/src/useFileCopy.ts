import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { ClipboardPaste, Copy, Scissors, X } from 'lucide-react'
import { asPng, maxClipFile } from './currentClipboard'
import type { Translate, MenuAction, PopupState } from './controls'
import { isImage, isText, type FileItem } from './model'
import { content } from './storage'

// The in-app clipboard keeps references, not copies of potentially large
// files. Never read the system clipboard or publish a clip to another device.
function copyToSystem(item: FileItem, signal: AbortSignal) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return
  const image = isImage(item) && (item.size ?? Infinity) <= maxClipFile
  if (!image && !isText(item)) return
  const data = content(item, signal).then(async (blob) => {
    signal.throwIfAborted()
    if (image) return asPng(blob)
    const bytes = await blob.arrayBuffer()
    const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (value.includes('\0')) throw Error()
    return new Blob([value], { type: 'text/plain' })
  })
  // Some engines may reject write() before consuming the delayed value.
  void data.catch(() => {})
  // Safari requires write() itself to be called during the user gesture.
  const type = image ? 'image/png' : 'text/plain'
  return navigator.clipboard.write([new ClipboardItem({ [type]: data })])
}

type Paste<T> = (files: T[], signal: AbortSignal) => Promise<string> | string

const cutDuration = 2 * 60_000
type Selection<T> = { files: T[]; expires?: number }
type Move<T> = {
  canCut: (items: T[]) => boolean
  canPaste: (items: T[]) => boolean
  paste: (items: T[]) => Promise<void> | void
}

export function useFileCopy<T extends FileItem>(
  t: Translate,
  toast: (text: string) => void,
  destination: Paste<T> | undefined,
  move: Move<T>,
) {
  const [pending, setPending] = useState<Selection<T>>()
  // Menus hold callbacks from when they opened. A stale Paste command must
  // never move an item after its cut timed out or was superseded.
  const active = useRef<Selection<T> | undefined>(undefined)
  const cutting = pending?.expires !== undefined
  const cutRows = useMemo(
    () => (pending?.expires ? new Map(pending.files.map((item) => [item.id, item])) : undefined),
    [pending],
  )
  const isCut = (item: FileItem) => {
    const source = cutRows?.get(item.id)
    return !!source && source.changed === item.changed && source.parent === item.parent
  }
  function remember(next?: Selection<T>) {
    active.current = next
    setPending(next)
  }
  const [busy, setBusy] = useState(false)
  const current = useRef<AbortController | null>(null)
  const writing = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      current.current?.abort()
      writing.current?.abort()
    },
    [],
  )
  const lostAccess = cutting && !move.canCut(pending.files)
  useEffect(() => {
    if (!pending?.expires || busy) return
    const timer = window.setTimeout(
      () => {
        if (active.current === pending && !writing.current) remember()
      },
      lostAccess ? 0 : Math.max(0, pending.expires - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [pending, busy, lostAccess])

  function cancelCut() {
    if (!cutting || active.current !== pending || writing.current) return
    remember()
    toast(t('已取消剪切', 'Cut canceled'))
  }
  function cut(items: T[]) {
    if (writing.current || !move.canCut(items)) return false
    current.current?.abort()
    remember({ files: items, expires: Date.now() + cutDuration })
    toast(t('已剪切，请在 2 分钟内到目标文件夹粘贴', 'Cut. Paste in another folder within 2 minutes.'))
    return true
  }
  function copy(items: T[]) {
    if (writing.current || !items.length || items.some((i) => i.folder)) return
    current.current?.abort()
    remember({ files: items })
    const ctrl = (current.current = new AbortController())
    const note = t('已复制，可在文件夹内粘贴', 'Copied. Paste inside a folder.')
    toast(
      items.length > 1 ? t('已复制 ' + items.length + ' 个文件', 'Copied ' + items.length + ' files') : note,
    )
    if (items.length !== 1) return
    try {
      const item = items[0]
      void copyToSystem(item, ctrl.signal)
        ?.then(() => {
          if (!ctrl.signal.aborted)
            toast(
              isImage(item)
                ? t('已复制图片和文件', 'Image and file copied')
                : t('已复制文本和文件', 'Text and file copied'),
            )
        })
        .catch(() => {
          /* The in-app copy remains available on HTTP and in private browsing. */
        })
    } catch {
      /* Unsupported clipboard data type. */
    }
  }
  const canPaste = pending && (cutting ? !lostAccess && move.canPaste(pending.files) : !!destination)
  async function paste() {
    if (!pending || active.current !== pending || !canPaste || writing.current) return
    if (pending.expires && Date.now() >= pending.expires) {
      remember()
      return
    }
    current.current?.abort()
    const ctrl = (writing.current = new AbortController())
    setBusy(true)
    toast(t('正在粘贴…', 'Pasting…'))
    try {
      if (cutting) await move.paste(pending.files)
      else if (destination) {
        const result = await destination(pending.files, ctrl.signal)
        if (!ctrl.signal.aborted) toast(result)
      }
    } catch (error) {
      if (!ctrl.signal.aborted) toast(error instanceof Error ? error.message : t('无法粘贴', 'Paste failed'))
    } finally {
      writing.current = null
      if (!ctrl.signal.aborted) {
        setBusy(false)
        if (cutting && active.current === pending) remember()
      }
    }
  }
  const cancel: MenuAction | undefined = cutting
    ? {
        label: t('取消剪切', 'Cancel cut'),
        icon: X,
        disabled: busy,
        run: cancelCut,
      }
    : undefined
  function actionsFor(file: T): MenuAction[] {
    const actions: MenuAction[] = []
    if (!file.folder)
      actions.push({
        label: t('复制', 'Copy'),
        icon: Copy,
        disabled: busy,
        run: () => copy([file]),
      })
    if (isCut(file) && cancel) actions.push(cancel)
    else if (move.canCut([file]))
      actions.push({
        label: t('剪切', 'Cut'),
        icon: Scissors,
        disabled: busy,
        run: () => cut([file]),
      })
    return actions
  }
  const actions: MenuAction[] = []
  if (canPaste)
    actions.push({
      label: t('粘贴', 'Paste'),
      icon: ClipboardPaste,
      disabled: busy,
      run: () => void paste(),
    })
  if (cancel) actions.push(cancel)
  function context(menu: (v: PopupState) => void) {
    return (e: MouseEvent<HTMLDivElement>) => {
      if (
        !actions.length ||
        e.defaultPrevented ||
        (e.target as Element).closest('button,input,textarea,.file-row,a')
      )
        return
      e.preventDefault()
      menu({ x: e.clientX, y: e.clientY, items: actions })
    }
  }
  return {
    actionsFor,
    actions,
    context,
    cut,
    isCut,
    shortcuts: { copy, cut, cancelCut: cancel?.run, paste: canPaste ? () => void paste() : undefined },
  }
}
