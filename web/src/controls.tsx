import { createPortal } from 'react-dom'
import { CreateMenu, GlassTools, IconButton, Question, RefreshButton } from './GlassUI'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassButton, GlassCard } from '@/components/liquid-glass'
export { IconButton } from './GlassUI'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject, PointerEvent, MouseEvent, CSSProperties } from 'react'
import { Check, Search, Trash2, X, LayoutGrid, List } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export type Translate = (zh: string, en: string) => string
export const Language = createContext<Translate>((zh) => zh)
export const useT = () => useContext(Language)

const narrowQuery = '(max-width: 820px), (pointer: coarse) and (max-height: 520px) and (max-width: 1024px)'
export function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(narrowQuery).matches)
  useEffect(() => {
    const media = matchMedia(narrowQuery)
    const update = () => setNarrow(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return narrow
}

export function useCompactSidebar() {
  const key = 'pf.sidebar.compact'
  const [compact, set] = useState(() => {
    try {
      return localStorage.getItem(key) === '1'
    } catch {
      return false
    }
  })
  function update(value: boolean) {
    set(value)
    try {
      localStorage.setItem(key, value ? '1' : '0')
    } catch {
      /* private browsing */
    }
  }
  return [compact, update] as const
}

export function HomeTools({
  refresh,
  list,
  toggle,
  children,
}: {
  refresh: () => void | Promise<unknown>
  list: boolean
  toggle: () => void
  children: ReactNode
}) {
  const t = useT()
  return (
    <GlassTools className="pf-device-tools" label={t('设备操作', 'Device actions')}>
      <RefreshButton group label={t('刷新设备', 'Refresh devices')} refresh={refresh} />
      <IconButton
        label={list ? t('卡片视图', 'Card view') : t('列表视图', 'List view')}
        icon={list ? LayoutGrid : List}
        size={20}
        onClick={toggle}
      />
      {children}
    </GlassTools>
  )
}
export function SearchBar({
  value,
  onChange,
  placeholder,
  create,
}: {
  create?: MenuAction[]
  value: string
  onChange: (v: string) => void
  placeholder: string
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [expanded, expand] = useState(false)
  const open = expanded || !!value
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (expanded) input.current?.focus()
    else if (!open && restoreFocus.current) {
      trigger.current?.focus({ preventScroll: true })
      restoreFocus.current = false
    }
  }, [expanded, open])
  useEffect(() => {
    function focus(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing || e.key.toLowerCase() !== 'k') return
      if (document.querySelector('dialog[open], [role="menu"]')) return
      e.preventDefault()
      expand(true)
      input.current?.select()
    }
    window.addEventListener('keydown', focus)
    return () => window.removeEventListener('keydown', focus)
  }, [])
  function close(keyboard: boolean) {
    restoreFocus.current = keyboard
    expand(false)
    onChange('')
  }
  const title = t('新建', 'New')
  if (!open && create?.length)
    return (
      <CreateMenu
        title={title}
        items={create}
        search={
          <button
            type="button"
            ref={trigger}
            className="pf-search-toggle"
            aria-label={placeholder}
            title={placeholder}
            aria-expanded="false"
            aria-keyshortcuts="Control+K Meta+K"
            onClick={() => expand(true)}
          >
            <Search aria-hidden />
          </button>
        }
      />
    )
  if (!open)
    return (
      <GlassButton
        ref={trigger}
        className="pf-search-toggle w-10 !px-0"
        aria-label={placeholder}
        title={placeholder}
        aria-expanded="false"
        aria-keyshortcuts="Control+K Meta+K"
        icon={<Search aria-hidden />}
        onClick={() => expand(true)}
      />
    )
  return (
    <>
      <div
        className="pf-search-field"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) expand(false)
        }}
      >
        <GlassInput
          ref={input}
          id="main-search"
          size="md"
          className="w-full"
          start={<Search aria-hidden />}
          clearLabel={t('清除', 'Clear')}
          aria-keyshortcuts="Control+K Meta+K"
          enterKeyHint="search"
          type="search"
          inputMode="search"
          spellCheck={false}
          placeholder={placeholder}
          value={value}
          aria-label={placeholder}
          onValueChange={onChange}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              e.stopPropagation()
              e.preventDefault()
              close(true)
            }
          }}
        />
      </div>
      {!!create?.length && <CreateMenu title={title} items={create} />}
    </>
  )
}

// The keyboard can pan and shrink just the visual viewport on mobile.
export function fitKeyboard(target: HTMLElement) {
  const viewport = window.visualViewport
  if (!viewport) return
  function reset() {
    delete target.dataset.keyboard
    for (const part of ['top', 'height', 'bottom']) target.style.removeProperty('--keyboard-' + part)
  }
  function adjust() {
    const { scale, height, offsetTop } = viewport!
    if (Math.abs(scale - 1) > 0.02 || height >= window.innerHeight - 1) return reset()
    const top = Math.max(0, offsetTop)
    target.style.setProperty('--keyboard-height', height + 'px')
    target.style.setProperty('--keyboard-top', top + 'px')
    target.style.setProperty('--keyboard-bottom', Math.max(0, window.innerHeight - top - height) + 'px')
    target.dataset.keyboard = height < 300 ? 'compact' : 'visible'
  }
  adjust()
  viewport.addEventListener('resize', adjust)
  viewport.addEventListener('scroll', adjust)
  window.addEventListener('resize', adjust)
  return () => {
    viewport.removeEventListener('resize', adjust)
    viewport.removeEventListener('scroll', adjust)
    window.removeEventListener('resize', adjust)
    reset()
  }
}

export function Modal({
  dialogRef,
  title,
  captionAction,
  captionTools,
  subtitle,
  graphic,
  children,
  close,
  childrenTop,
  style,
  className = '',
}: {
  dialogRef?: RefObject<HTMLDialogElement | null>
  title: string
  captionTools?: ReactNode
  captionAction?: { label: string; pressed: boolean; run: () => void }
  subtitle?: string
  graphic?: ReactNode
  children: ReactNode
  close: () => void
  childrenTop?: ReactNode
  style?: CSSProperties
  className?: string
}) {
  const fallback = useRef<HTMLDialogElement>(null)
  const ref = dialogRef ?? fallback
  const t = useT()
  useLayoutEffect(() => {
    const d = ref.current!
    d.showModal()
    const input = d.querySelector<HTMLInputElement>('input[data-initial]')
    if (input) {
      input.focus()
      input.setSelectionRange(0, Number(input.dataset.initial) || input.value.length)
    } else d.focus()
    return () => d.close()
  }, [])
  const editing = className.split(' ').includes('editing')
  useLayoutEffect(() => {
    const d = ref.current!
    if (
      editing ||
      d.querySelector('.name-form, .preview-share') ||
      d.matches('.sharing-sheet, .restore-sheet')
    )
      return fitKeyboard(d)
  }, [editing])
  const overlay = className.split(' ').some((part) => part === 'media-overlay' || part === 'file-view')
  const Caption = overlay ? GlassCard : 'div'
  const dismiss = (
    <IconButton
      glassSize={overlay ? undefined : 'md'}
      label={t('关闭', 'Close')}
      className="sheet-x"
      icon={X}
      size={19}
      onClick={close}
    />
  )
  return (
    <dialog
      ref={ref}
      aria-label={title}
      style={style}
      className={'sheet ' + className}
      onCancel={(e) => {
        // A nested viewer can be portalled to body. React still propagates
        // its cancel event through the parent dialog's component tree.
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        if (!e.currentTarget.querySelector('[role="alertdialog"]')) close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="sheet-inner">
        <header className="sheet-title">
          {subtitle ? (
            <Caption className={overlay ? 'media-heading rounded-full' : 'media-heading'}>
              {dismiss}
              <div className="media-caption">
                {graphic}
                <h2 title={title}>
                  {captionAction ? (
                    <button
                      className="caption-action"
                      aria-label={captionAction.label}
                      title={captionAction.label}
                      aria-pressed={captionAction.pressed}
                      onClick={captionAction.run}
                    >
                      {title}
                    </button>
                  ) : (
                    title
                  )}
                </h2>
                <small>{subtitle}</small>
              </div>
              {captionTools}
            </Caption>
          ) : (
            <>
              {dismiss}
              <h2>{title}</h2>
            </>
          )}
          {childrenTop}
        </header>
        {children}
      </div>
    </dialog>
  )
}

export type Prompt = {
  title: string
  path?: string
  detail: string
  accept: string
  run: () => void
  danger?: boolean
}
export function Confirm({ prompt, close }: { prompt: Prompt; close: () => void }) {
  const t = useT()
  // A native modal makes everything outside it inert, including portals
  // under document.body. Keep a nested confirmation in that same top layer.
  const [host] = useState(() => Array.from(document.querySelectorAll('dialog.sheet[open]')).at(-1))
  const question = <Question prompt={prompt} t={t} close={close} inline={!!host} />
  return host ? createPortal(question, host) : question
}
export function ClearTransfers({
  count,
  clear,
  close,
}: {
  count: number
  clear: () => void
  close: () => void
}) {
  const t = useT()
  return (
    <Confirm
      close={close}
      prompt={{
        title: t('清除传输记录', 'Clear transfer history'),
        detail: t(
          '清除这 ' + count + ' 条记录？已上传和下载的文件都会保留。',
          'Clear ' +
            count +
            (count === 1 ? ' record?' : ' records?') +
            ' Uploaded and downloaded files will be kept.',
        ),
        accept: t('清除', 'Clear'),
        run: clear,
        danger: true,
      }}
    />
  )
}

export type MenuAction = {
  key?: string
  label: string
  icon: LucideIcon
  run: () => void
  danger?: boolean
  active?: boolean
  group?: boolean
  hint?: string
  disabled?: boolean
  tone?: 'more' | 'favorite' | 'delete' | 'edit'
}
export type Anchor = { x: number; y: number; right?: boolean; trigger?: HTMLElement; source?: HTMLElement }
export type PopupState = Anchor & { items: MenuAction[]; floating?: boolean; focus?: string }
export function anchor(e: MouseEvent<HTMLElement>): Anchor {
  const r = e.currentTarget.getBoundingClientRect()
  return { x: r.right, y: r.bottom + 7, right: true, trigger: e.currentTarget }
}
export function Popup({ menu, close }: { menu: PopupState; close: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const pressedMenu = useRef<PopupState | null>(null)
  const { items, x, y, right, floating, trigger, source = trigger } = menu
  useLayoutEffect(() => {
    const el = box.current!
    const opener = trigger || document.activeElement
    function position() {
      const viewport = window.visualViewport
      const height = viewport?.height ?? innerHeight
      const top = viewport?.offsetTop ?? 0
      el.style.setProperty('--menu-height', height + 'px')
      const { offsetWidth: w, offsetHeight: h } = el
      const left = floating ? x - w / 2 : right ? x - w : x
      el.style.left = Math.max(10, Math.min(innerWidth - w - 10, left)) + 'px'
      const bottom = top + height - 12
      // Prefer the free space on either side of the finger. If the entire
      // row doesn't fit, keep every action inside the visual viewport.
      const below = floating ? y + 16 : y
      const above = y - h - (right ? 49 : floating ? 16 : 18)
      const up = below + h > bottom && (!floating || above >= top + 10 || y > top + height / 2)
      el.style.top = Math.max(top + 10, Math.min(bottom - h, up ? above : below)) + 'px'
    }
    position()
    el.focus({ preventScroll: true })
    // A scroll that brought the row into view may already be queued when
    // the context menu opens. Dismiss only if its anchor actually moved.
    const original = source?.getBoundingClientRect()
    function dismiss(ev: Event) {
      if (ev.type === 'scroll' && original && source?.isConnected) {
        const now = source.getBoundingClientRect()
        if (now.top === original.top && now.left === original.left) return
      }
      if (!el.contains(ev.target as Node)) close()
    }
    function pressOutside(ev: globalThis.PointerEvent) {
      if (el.contains(ev.target as Node)) return
      ev.stopPropagation()
      ev.preventDefault()
      // The menu disappears on press. Consume the click that follows release
      // even if Safari retargets it to a different row. A scroll may produce
      // no click at all, so always retire this guard on the next interaction.
      const guard = new AbortController()
      const opts = { capture: true, signal: guard.signal }
      const clear = () => guard.abort()
      function consume(event: Event) {
        clear()
        event.preventDefault()
        event.stopPropagation()
      }
      window.addEventListener('click', consume, opts)
      window.addEventListener('contextmenu', consume, opts)
      for (const type of ['pointerdown', 'pointercancel', 'keydown'])
        window.addEventListener(type, clear, opts)
      window.addEventListener('blur', clear, { signal: guard.signal })
      close()
    }
    function clickOutside(ev: globalThis.MouseEvent) {
      if (el.contains(ev.target as Node)) return
      ev.preventDefault()
      ev.stopPropagation()
      // Ignore the synthetic release of the very hold that opened this menu.
      if (!floating || ev.detail === 0) close()
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.isComposing) return
      if (ev.key === 'Escape' || ev.key === 'Tab') {
        if (ev.key === 'Escape') ev.preventDefault()
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
        close()
        return
      }
      const backward = ev.key === 'ArrowUp'
      const forward = ev.key === 'ArrowDown'
      if (!backward && !forward && ev.key !== 'Home' && ev.key !== 'End') return
      ev.preventDefault()
      const options = [...el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      const i = options.indexOf(document.activeElement as HTMLButtonElement)
      const next =
        ev.key === 'Home'
          ? 0
          : ev.key === 'End' || (i < 0 && backward)
            ? options.length - 1
            : (i + (forward ? 1 : -1) + options.length) % options.length
      options[next]?.focus()
    }
    document.addEventListener('click', clickOutside, true)
    document.addEventListener('pointerdown', pressOutside, true)
    document.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', position)
    window.visualViewport?.addEventListener('resize', position)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', clickOutside, true)
      document.removeEventListener('pointerdown', pressOutside, true)
      document.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('resize', position)
      document.removeEventListener('keydown', onKey)
    }
  }, [x, y, floating, right, items, close, trigger, source])
  return (
    <div
      className={'popover ' + (floating ? 'floating' : '')}
      role="menu"
      aria-orientation="vertical"
      ref={box}
      tabIndex={-1}
      onPointerDownCapture={() => {
        pressedMenu.current = menu
      }}
      onClickCapture={(e) => {
        // A tall menu can open under the finger. The browser may retarget
        // the long press's compatibility click to an action on release.
        if (floating && e.detail > 0 && pressedMenu.current !== menu) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      <GlassCard className="pf-menu-frame rounded-3xl">
        <div className="pf-menu-body">
          {items.map(({ icon: Icon, ...action }) => (
            <button
              key={action.key || action.label}
              type="button"
              role="menuitem"
              title={action.hint ? action.label + ' · ' + action.hint : action.label}
              aria-label={action.label}
              aria-description={action.hint}
              className={(action.danger ? 'red ' : '') + (action.group ? 'new-group ' : '')}
              onClick={() => {
                close()
                action.run()
              }}
              disabled={action.disabled}
            >
              <Icon size={18} />
              <span>{action.label}</span>
              {action.hint && <small>{action.hint}</small>}
              {action.active && <Check size={16} />}
            </button>
          ))}
        </div>
      </GlassCard>
    </div>
  )
}

export function InteractiveRow({
  children,
  onMenu,
  onRemove,
  removeLabel,
  swipe,
  reorderable = false,
  css = '',
  rowId,
}: {
  children: ReactNode
  onMenu: (pt: Anchor, compact: boolean) => void
  onRemove?: () => void
  removeLabel?: string
  swipe?: (pt: Anchor) => MenuAction[]
  reorderable?: boolean
  css?: string
  rowId: string
}) {
  const t = useT()
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const gesture = useRef({
    x: 0,
    y: 0,
    was: 0,
    current: 0,
    tracking: false,
    block: false,
    drag: false,
    timer: 0,
  })
  const tracking = useRef<AbortController | undefined>(undefined)
  const root = useRef<HTMLDivElement>(null)
  const width = swipe ? swipe({ x: 0, y: 0 }).length * 61 + 7 : 74
  const showLongMenu = (s: typeof gesture.current) => {
    onMenu({ x: s.x, y: s.y, source: root.current ?? undefined }, true)
  }
  useLayoutEffect(() => {
    const s = gesture.current
    s.tracking = s.drag = false
    setDragging(false)
    setOffset(0)
    return () => {
      tracking.current?.abort()
      window.clearTimeout(s.timer)
    }
  }, [width, rowId])
  useEffect(() => {
    if (offset === 0 || dragging) return
    function close(e: Event) {
      if (!root.current?.contains(e.target as Node)) setOffset(0)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') setOffset(0)
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', escape)
    }
  }, [offset, dragging])
  function down(e: PointerEvent<HTMLDivElement>) {
    const s = gesture.current
    if (!e.isPrimary) return
    s.block = false
    if (e.pointerType === 'mouse' || (e.target as Element).closest('.more-btn')) return
    const { pointerId, currentTarget } = e
    tracking.current?.abort()
    const ctrl = new AbortController()
    tracking.current = ctrl
    const capture = { capture: true, signal: ctrl.signal }
    s.x = e.clientX
    s.y = e.clientY
    s.tracking = true
    s.drag = false
    s.was = offset
    // A finger can leave this card (or its moving contents) before release.
    // Own just this pointer until it ends, even if WebKit changes the target.
    const cancel = () => finish(true)
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerId !== pointerId || root.current?.hasAttribute('data-lifted')) return
        move(event, currentTarget)
      },
      capture,
    )
    window.addEventListener(
      'pointerup',
      (event) => {
        if (event.pointerId === pointerId) finish(false)
      },
      capture,
    )
    window.addEventListener(
      'pointercancel',
      (event) => {
        if (event.pointerId === pointerId) cancel()
      },
      capture,
    )
    window.addEventListener('pointerdown', cancel, capture)
    window.addEventListener('blur', cancel, { signal: ctrl.signal })
    if (swipe || onRemove)
      window.addEventListener(
        'touchmove',
        (event) => {
          // Only suppress native panning once the horizontal direction is clear.
          if (s.drag && event.cancelable && event.touches.length === 1) event.preventDefault()
        },
        { ...capture, passive: false },
      )
    // The device group owns the hold timer and the transition from menu to drag.
    if (reorderable && !offset) return
    s.timer = window.setTimeout(() => {
      s.block = true
      finish(true)
      setOffset(0)
      showLongMenu(s)
    }, 510)
  }
  function move(e: globalThis.PointerEvent, card: HTMLDivElement) {
    const s = gesture.current
    if (!s.tracking) return
    const dx = e.clientX - s.x,
      dy = e.clientY - s.y
    if (Math.abs(dx) < 7 && Math.abs(dy) < 7 && !s.drag) return
    window.clearTimeout(s.timer)
    if (!s.drag) {
      if (Math.abs(dy) > Math.abs(dx) || (!onRemove && !swipe)) return finish(true)
      if (e.isTrusted) {
        try {
          card.setPointerCapture(e.pointerId)
        } catch {
          // The window listeners also handle browsers without capture.
        }
      }
      s.drag = true
      s.block = true
      setDragging(true)
    }
    s.current = Math.min(width + 10, Math.max(0, s.was - dx))
    setOffset(s.current)
  }
  function finish(cancelled: boolean) {
    tracking.current?.abort()
    tracking.current = undefined
    const s = gesture.current
    window.clearTimeout(s.timer)
    s.tracking = false
    if (s.drag) {
      setOffset(cancelled ? s.was : s.current > Math.min(54, width * 0.44) ? width : 0)
      setDragging(false)
      s.drag = false
    }
  }
  return (
    <div
      className={'interactive ' + css + (offset > 0 ? ' swiped' : '')}
      ref={root}
      data-row={rowId}
      style={{ '--swipe': offset + 'px' } as CSSProperties}
      onContextMenu={(e) => {
        e.preventDefault()
        const s = gesture.current
        window.clearTimeout(s.timer)
        if (s.tracking || s.block) {
          if (s.drag) return
          finish(true)
          if (!s.block) showLongMenu(s)
          s.block = true
          return
        }
        const rect = e.currentTarget.getBoundingClientRect()
        onMenu(
          { x: e.clientX || rect.left + 55, y: e.clientY || rect.bottom, source: e.currentTarget },
          false,
        )
      }}
    >
      {swipe && offset > 0 && (
        <div className="swipe-actions" style={{ width: width - 5 }}>
          {swipe({
            x: window.innerWidth - 22,
            y: (root.current?.getBoundingClientRect().bottom || 80) + 6,
            right: true,
            source: root.current ?? undefined,
          }).map(({ icon: Icon, label, tone, run, disabled }) => (
            <button
              key={label}
              aria-label={label}
              className={'swipe-action ' + tone}
              disabled={disabled}
              onClick={() => {
                setOffset(0)
                run()
              }}
            >
              <span>
                <Icon size={21} strokeWidth={2.2} />
              </span>
              <small>{label}</small>
            </button>
          ))}
        </div>
      )}
      {!swipe && onRemove && offset > 0 && (
        <IconButton
          icon={Trash2}
          className="swipe-delete"
          onClick={() => {
            setOffset(0)
            onRemove()
          }}
          label={removeLabel || t('删除', 'Delete')}
        />
      )}
      <div
        className={'slide-contents' + (dragging ? ' dragging' : '')}
        onPointerDown={down}
        onClickCapture={(e) => {
          if (gesture.current.block || offset) {
            e.stopPropagation()
            e.preventDefault()
            // Some touch engines send a compatibility click after the
            // swipe. Only a new tap should close the exposed actions.
            if (!gesture.current.block) setOffset(0)
            gesture.current.block = false
          }
        }}
      >
        {children}
      </div>
    </div>
  )
}
