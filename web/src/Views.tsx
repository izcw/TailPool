import { previewKind } from './storage'
import { useDeviceReorder } from './useDeviceReorder'
import { SettingSelect } from './GlassUI'
import { GlassButton } from '@/components/liquid-glass'
import { memo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  Download,
  Eye,
  FolderInput,
  FolderPlus,
  FolderOpen,
  HardDrive,
  Inbox,
  Languages,
  Moon,
  Palette,
  RefreshCw,
  WifiOff,
  FolderClosed,
  Ellipsis,
  Pencil,
  Trash2,
  Star,
  Sun,
  Monitor,
  FileQuestion,
  ArrowUpDown,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { TransferState } from './live/Transfers'
import type { Device, FileItem, Library, Preferences } from './model'
import { children, timeString, fileSize, canWrite, canRemove, deviceOf, validName } from './model'
import { savePicker } from './storage'
import { DeviceArt, FileArt } from './Art'
import type { FolderContents } from './folderContents'
import { Confirm, useNarrow, useT, InteractiveRow } from './controls'
import type { Anchor, MenuAction } from './controls'

export function Empty({ icon: Icon = Inbox, children }: { icon?: LucideIcon; children: string }) {
  return (
    <div className="empty" role="status">
      <Icon size={42} strokeWidth={1.35} />
      <span>{children}</span>
    </div>
  )
}

export type DeviceActions = {
  reorder: (ids: string[]) => void
  open: (d: Device) => void
  menu: (d: Device, pt: Anchor, compact: boolean) => void
  dismissMenu: () => void
  rename: (d: Device) => void
  remove: (d: Device) => void
}
export type DeviceIssue = 'offline' | 'checking' | 'unavailable' | 'empty' | 'removed' | 'denied'
export function DeviceNotice({
  device,
  issue = 'offline',
  addFolder,
  busy,
  retry,
  detail,
}: {
  device?: Device
  issue?: DeviceIssue
  addFolder?: () => void
  busy?: boolean
  retry?: () => void
  detail?: string
}) {
  const t = useT()
  const checking = issue === 'checking'
  const empty = issue === 'empty'
  const Badge = checking ? Ellipsis : empty ? FolderClosed : WifiOff
  const title = checking
    ? t('正在连接设备', 'Connecting')
    : empty
      ? t('暂无共享文件夹', 'No shared folders')
      : issue === 'offline'
        ? t('设备离线', 'Device offline')
        : issue === 'removed'
          ? t('设备已移除', 'Device removed')
          : issue === 'denied'
            ? t('无法访问此设备', 'Access unavailable')
            : t('无法连接共享服务', 'Sharing service unavailable')
  const explain =
    detail ||
    (issue === 'unavailable'
      ? t(
          '请确认对方已启动 TailPool、开启共享，并检查连接端口。',
          'Check that TailPool is running, sharing is on, and the port is correct.',
        )
      : empty
        ? t('请在对方设备的共享设置中添加文件夹。', 'Add a folder in Sharing on the other device.')
        : issue === 'denied'
          ? t(
              '请检查两台设备的账号、访问权限和应用版本。',
              'Check account access and app versions on both devices.',
            )
          : '')
  return (
    <section className="device-notice" role="status" aria-busy={!!busy || checking}>
      <div className="device-illustration">
        <DeviceArt machine={device?.machine || 'windows'} />
        <span>
          <Badge size={17} strokeWidth={1.8} />
        </span>
      </div>
      <div>
        <h2>
          {title}
          {checking && (
            <span className="connection-dots" aria-hidden="true">
              …
            </span>
          )}
        </h2>
        {explain && <p>{explain}</p>}
      </div>
      {empty && addFolder && (
        <GlassButton size="md" onClick={addFolder}>
          <FolderPlus size={16} />
          {t('新建共享文件夹', 'New shared folder')}
        </GlassButton>
      )}
      {retry && !checking && (
        <GlassButton size="md" disabled={busy} onClick={retry}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} />
          {empty ? t('刷新', 'Refresh') : t('重新连接', 'Retry')}
        </GlassButton>
      )}
    </section>
  )
}

export function DeviceList({
  devices,
  icon,
  active,
  actions,
  side = false,
  list = false,
}: {
  devices: Device[]
  icon?: (d: Device) => ReactNode
  active?: string
  actions: DeviceActions
  side?: boolean
  list?: boolean
}) {
  const t = useT()
  const reorder = useDeviceReorder(devices, actions)
  const narrow = useNarrow()
  function shortcuts(d: Device, pt: Anchor) {
    const items: MenuAction[] = [
      { icon: Ellipsis, label: t('更多', 'More'), tone: 'more', run: () => actions.menu(d, pt, true) },
      { icon: Pencil, label: t('重命名', 'Rename'), tone: 'edit', run: () => actions.rename(d) },
    ]
    if (list && d.id !== 'host')
      items.push({ icon: Trash2, label: t('移除', 'Remove'), tone: 'delete', run: () => actions.remove(d) })
    return items
  }
  if (!devices.length) return <Empty icon={HardDrive}>{t('没有匹配的设备', 'No devices found')}</Empty>
  return (
    <div
      {...reorder}
      className={'devices ' + (side ? 'side-devices' : list ? 'device-lines' : 'device-cards')}
    >
      {devices.map((d) => (
        <InteractiveRow
          key={d.id}
          rowId={d.id}
          reorderable={devices.length > 1}
          css={'device-item' + (active === d.id ? ' current' : '') + (d.online ? '' : ' offline')}
          onMenu={(pt, compact) => actions.menu(d, pt, compact)}
          swipe={narrow && !side ? (pt) => shortcuts(d, pt) : undefined}
        >
          <button
            className="device-hit"
            aria-keyshortcuts={
              devices.length > 1 ? 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' : undefined
            }
            title={
              side
                ? d.name + ' · ' + d.address + ' · ' + (d.online ? t('在线', 'Online') : t('离线', 'Offline'))
                : undefined
            }
            onClick={() => actions.open(d)}
            aria-current={active === d.id ? 'page' : undefined}
          >
            {icon ? icon(d) : <DeviceArt machine={d.machine} />}
            <span className="two-lines">
              <strong>{d.name}</strong>
              <small>{d.address}</small>
            </span>
            <span
              role="img"
              aria-label={d.online ? t('在线', 'Online') : t('离线', 'Offline')}
              title={d.online ? t('在线', 'Online') : t('离线', 'Offline')}
              className={'status ' + (d.online ? 'on' : '')}
            />
          </button>
        </InteractiveRow>
      ))}
    </div>
  )
}

// Highlight the actual visible list row (or grid tile) after navigation.
// Query within the rendered list so filenames need no CSS selector escaping.
export function useLocationMarker() {
  const [located, locate] = useState('')
  useEffect(() => {
    if (!located) return
    const frame = requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>('.browse-scroll .file-row.is-located')
      row?.scrollIntoView({ block: 'center', inline: 'nearest' })
    })
    const timer = window.setTimeout(() => locate(''), 3200)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [located])
  return { located, locate }
}

type RenameAction = { id: string; submit: (value: string) => Promise<void>; cancel: () => void }
export type ItemActions = {
  renaming?: RenameAction
  isCut?: (i: FileItem) => boolean
  located?: string
  open: (i: FileItem) => void
  menu: (i: FileItem, pt: Anchor, compact: boolean) => void
  remove?: (i: FileItem) => void
  swipe?: (i: FileItem, pt: Anchor) => MenuAction[]
  focused?: string
  select: (i: FileItem, range?: boolean) => void
  inspect?: (i: FileItem) => void
  inspected?: string
  locate: (id: string) => void
}
type FilesProps = {
  folderContents: FolderContents
  lib: Library
  items: FileItem[]
  actions: ItemActions
  selecting: boolean
  selected: string[]
  layout: 'grid' | 'list'
  type?: 'shares' | 'location' | 'recent' | 'normal'
  narrow: boolean
}
// WebKit can keep an offscreen tile skipped after a jump or a layout change.
// Ask it to paint rows shortly before they enter the scroll viewport.
function observeFileRows(list: HTMLDivElement | null) {
  if (!list || !window.IntersectionObserver) return
  const visible = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) entry.target.toggleAttribute('data-nearby', entry.isIntersecting)
    },
    { root: list.closest('.browse-scroll'), rootMargin: '320px 0px' },
  )
  for (const row of list.children) visible.observe(row)
  const pages = new MutationObserver((changes) => {
    for (const change of changes) {
      for (const row of change.removedNodes) if (row instanceof HTMLElement) visible.unobserve(row)
      for (const row of change.addedNodes) if (row instanceof HTMLElement) visible.observe(row)
    }
  })
  pages.observe(list, { childList: true })
  return () => {
    pages.disconnect()
    visible.disconnect()
  }
}

function suffixOf(name: string) {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

// The input may disappear before pointerup, so the click guard outlives
// that one render. A fresh press (including a confirmation) is independent.
function consumeOutsidePress(e: PointerEvent) {
  e.preventDefault()
  e.stopImmediatePropagation()
  const guard = new AbortController()
  const options = { capture: true, signal: guard.signal }
  const done = () => {
    guard.abort()
    clearTimeout(timer)
  }
  const timer = window.setTimeout(done, 1500)
  window.addEventListener('pointerdown', done, options)
  window.addEventListener('pointercancel', done, options)
  const block = (event: MouseEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.type === 'click') done()
  }
  window.addEventListener('click', block, options)
  window.addEventListener('contextmenu', block, options)
}

function InlineName({ item, edit }: { item: FileItem; edit: RenameAction }) {
  const t = useT()
  const ref = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  const [warning, warn] = useState('')
  const accepted = useRef(false)
  const [error, fail] = useState('')
  useLayoutEffect(() => {
    const input = ref.current!
    const dot = item.folder ? -1 : item.name.lastIndexOf('.')
    input.focus({ preventScroll: true })
    input.setSelectionRange(0, dot > 0 ? dot : item.name.length)
    input.scrollLeft = 0
    input.scrollIntoView({ block: 'nearest' })
  }, [item.name, item.folder])
  function cancel() {
    if (pending.current) return
    pending.current = true
    edit.cancel()
  }
  const outside = useEffectEvent((e: PointerEvent) => {
    if (warning || !ref.current || e.target === ref.current || !e.isPrimary) return
    consumeOutsidePress(e)
    void save(true)
  })
  useLayoutEffect(() => {
    const press = (event: PointerEvent) => outside(event)
    window.addEventListener('pointerdown', press, true)
    return () => window.removeEventListener('pointerdown', press, true)
  }, [])
  function save(blur = false) {
    const input = ref.current
    if (!input || pending.current) return
    const value = input.value
    if (value === item.name || (blur && (error || !validName(value)))) return cancel()
    if (!validName(value)) return fail(t('文件名无效', 'Invalid name'))
    pending.current = input.readOnly = true
    if (!item.folder && suffixOf(value) !== suffixOf(item.name)) {
      accepted.current = false
      warn(value)
      return
    }
    void commit(value)
  }
  async function commit(value: string) {
    const input = ref.current
    if (!input) return
    try {
      await edit.submit(value)
    } catch (e) {
      if (!input.isConnected) return
      pending.current = input.readOnly = false
      fail(e instanceof Error ? e.message : String(e))
      input.focus()
    }
  }
  return (
    <span className="inline-name">
      <input
        ref={ref}
        aria-label={t('重命名', 'Rename')}
        defaultValue={item.name}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        enterKeyHint="done"
        onChange={() => fail('')}
        aria-invalid={!!error}
        onBlur={() => void save(true)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault()
            if (e.key === 'Escape') cancel()
            else void save()
          }
        }}
      />
      {error && <small role="alert">{error}</small>}
      {warning && (
        <Confirm
          prompt={{
            title: t('更改文件扩展名？', 'Change file extension?'),
            path: item.name + ' → ' + warning,
            detail: t(
              '更改扩展名不会转换文件格式，文件可能无法正常打开。',
              'Changing the extension does not convert the file. It may no longer open correctly.',
            ),
            accept: t('确认更改', 'Change extension'),
            danger: true,
            run: () => {
              accepted.current = true
              void commit(warning)
            },
          }}
          close={() => {
            warn('')
            if (accepted.current || !ref.current) return
            const input = ref.current
            pending.current = input.readOnly = false
            input.value = item.name
            input.focus({ preventScroll: true })
            input.select()
          }}
        />
      )}
    </span>
  )
}

// Only cache the presentation. Row gestures always use current permissions.
const FileContents = memo(function FileContents({
  item: i,
  folderContents,
  readOnly,
  grid,
  narrow,
  locationName,
  edit,
}: {
  edit?: RenameAction
  item: FileItem
  folderContents: FolderContents
  readOnly: boolean
  grid: boolean
  narrow: boolean
  locationName?: string
}) {
  const t = useT()
  const modified = i.changed ? timeString(i.changed) : ''
  const size = i.folder ? '' : fileSize(i.size)
  const mark = (
    <>
      {i.favorite && (
        <Star className="fav-mark" size={14} fill="currentColor" aria-label={t('已收藏', 'Favorite')} />
      )}
      {readOnly && <Eye size={16} className="eye-mark" aria-label={t('只读', 'Read only')} />}
    </>
  )
  return (
    <>
      <span className="art-frame" data-preview-origin={i.id}>
        <FileArt item={i} folderContents={folderContents} />
      </span>
      <span className="item-label">
        <span className="item-title">
          {edit ? (
            <InlineName item={i} edit={edit} />
          ) : (
            <>
              <span className="truncate">{i.name}</span>
              {mark}
            </>
          )}
        </span>
        <span className="meta" title={i.folder ? undefined : [modified, size].filter(Boolean).join(' · ')}>
          {grid && narrow ? (
            <>
              {modified.slice(0, 10)}
              <span className="grid-details">{[modified.slice(11), size].filter(Boolean).join(' · ')}</span>
            </>
          ) : (
            <>
              {modified}
              {size && (
                <span className="inline-size">
                  {!grid && modified && ' · '}
                  {size}
                </span>
              )}
            </>
          )}
        </span>
        {locationName !== undefined && <span className="meta location-mobile">{locationName}</span>}
      </span>
    </>
  )
})

export function Files({
  lib,
  folderContents,
  items,
  actions,
  layout,
  selecting,
  selected,
  type = 'normal',
  narrow,
}: FilesProps) {
  const t = useT()
  const selectedIds = new Set(selected)
  const grid = layout === 'grid'
  const location = !grid && (type === 'recent' || type === 'location')
  const recent = type === 'recent'
  const long = items.length > 32
  if (!items.length) return <Empty icon={FileQuestion}>{t('此文件夹为空', 'This folder is empty')}</Empty>
  return (
    <div
      key={long ? layout + (narrow ? '-phone' : '-desktop') : undefined}
      ref={long ? observeFileRows : undefined}
      className={
        'files ' + type + ' ' + layout + (selecting ? ' selecting' : '') + (long ? ' long-list' : '')
      }
    >
      {items.map((i) => {
        const readOnly = i.readOnly ?? !canWrite(lib, i.id)
        const edit = actions.renaming?.id === i.id ? actions.renaming : undefined
        const checked = selectedIds.has(i.id)
        const inspectable = !!actions.inspect && !narrow
        const pressed = selecting ? checked : inspectable ? actions.inspected === i.id : undefined
        // Live rows already have a location. Avoid walking the entire file
        // tree for every tile as additional pages are appended.
        let where = i.locationName || ''
        if (location && !where) {
          const here = lib.items.find((folder) => folder.id === i.parent)
          where =
            recent && here ? here.name : [deviceOf(lib, i.id)?.name, here?.name].filter(Boolean).join(' / ')
        }
        return (
          <InteractiveRow
            key={i.id}
            rowId={i.id}
            css={
              'file-row ' +
              (checked ? 'picked' : '') +
              (actions.inspected === i.id ? ' is-inspected' : '') +
              (actions.focused === i.id ? ' is-focused' : '') +
              (actions.isCut?.(i) ? ' is-cut' : '') +
              (actions.located === i.id ? ' is-located' : '')
            }
            swipe={narrow && !grid && !selecting && actions.swipe ? (pt) => actions.swipe!(i, pt) : undefined}
            onMenu={(pt, compact) => {
              if (!narrow || !selecting) actions.menu(i, pt, compact)
              else if (compact) actions.select(i)
            }}
            onRemove={
              narrow && !grid && !selecting && actions.remove && canRemove(lib, [i])
                ? () => actions.remove?.(i)
                : undefined
            }
          >
            {edit ? (
              <div
                className="open-item is-renaming"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.stopPropagation()}
              >
                <FileContents
                  item={i}
                  folderContents={folderContents}
                  readOnly={readOnly}
                  grid={grid}
                  narrow={narrow}
                  edit={edit}
                />
              </div>
            ) : (
              <button
                className="open-item"
                onPointerDown={(e) => {
                  if (e.button === 0 && !i.folder && !selecting && previewKind(i) === 'other')
                    void import('./preview/Reader').catch(() => {})
                }}
                aria-label={i.name}
                title={type === 'shares' ? undefined : i.name}
                onPointerEnter={
                  type === 'shares' && !narrow
                    ? (event) => {
                        // A native tooltip has its own window, which can outlive the tile
                        // during navigation. Keep the full label in the tile instead.
                        const title = event.currentTarget.querySelector<HTMLElement>('.item-title')
                        const label = title?.querySelector<HTMLElement>('.truncate')
                        if (title && label && label.scrollWidth > label.clientWidth)
                          title.dataset.fullName = i.name
                        else if (title) delete title.dataset.fullName
                      }
                    : undefined
                }
                aria-haspopup={narrow && selecting ? undefined : 'menu'}
                onKeyDown={(e) => {
                  if (narrow && selecting) return
                  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
                    e.preventDefault()
                    const rect = e.currentTarget.getBoundingClientRect()
                    actions.menu(
                      i,
                      { x: rect.left + 36, y: rect.top + rect.height / 2, trigger: e.currentTarget },
                      false,
                    )
                  }
                }}
                aria-pressed={pressed}
                onClick={(e) => {
                  if (selecting || e.ctrlKey || e.metaKey || (e.shiftKey && actions.inspect))
                    actions.select(i, e.shiftKey)
                  else if (
                    inspectable &&
                    e.detail === 1 &&
                    (e.nativeEvent as PointerEvent).pointerType !== 'touch'
                  )
                    actions.inspect?.(i)
                  else actions.open(i)
                }}
              >
                {selecting && (
                  <span className={'tick ' + (checked ? 'checked' : '')}>
                    {checked && <Check size={14} strokeWidth={3} />}
                  </span>
                )}
                <FileContents
                  item={i}
                  folderContents={folderContents}
                  readOnly={readOnly}
                  grid={grid}
                  narrow={narrow}
                  locationName={location && narrow ? where : undefined}
                />
              </button>
            )}
            {location && !narrow && (
              <button
                className="location"
                disabled={selecting}
                title={where}
                onClick={() => actions.locate(i.parent)}
              >
                <FolderOpen size={16} />
                <span className="truncate">{where}</span>
              </button>
            )}
            {location && !narrow && (
              <span className="col-size">
                {!i.folder
                  ? fileSize(i.size)
                  : i.locationName
                    ? '—'
                    : children(lib, i.id).length + t(' 项', ' items')}
              </span>
            )}
          </InteractiveRow>
        )
      })}
    </div>
  )
}

export function TransferLine({
  item,
  label,
  icon: Icon,
  at,
  place,
  open,
  state = 'present',
  source = false,
}: {
  item: FileItem
  state?: TransferState
  source?: boolean
  label: string
  icon: LucideIcon
  at: number
  place: string
  open?: () => void
}) {
  const t = useT()
  const status = {
    present: '',
    deleted: source ? t('源文件已删除', 'Source deleted') : t('已删除', 'Deleted'),
    moved: t('已移动', 'Moved'),
    replaced: t('已替换', 'Replaced'),
    changed: t('已修改', 'Modified'),
    unavailable: t('暂不可用', 'Unavailable'),
    checking: t('正在检查', 'Checking'),
  }[state]
  const disabled = !open || (state !== 'present' && state !== 'changed')
  const note = (status ? status + ' · ' : '') + label + ' · ' + place
  return (
    <button
      className={'transfer transfer-' + state}
      data-state={state}
      aria-label={
        (disabled && status && state !== 'checking' ? status : t('定位', 'Locate')) + ' · ' + item.name
      }
      title={note + ' / ' + item.name}
      aria-description={note}
      aria-busy={state === 'checking'}
      disabled={disabled}
      onClick={disabled ? undefined : open}
    >
      <span className="art-frame">
        <FileArt item={item} />
      </span>
      <span className="two-lines">
        <strong>{item.name}</strong>
        <small className="transfer-direction" title={label}>
          <Icon size={14} aria-label={label} />
          {place}
        </small>
        <small className="transfer-time">
          <span className="transfer-outcome">
            <Icon size={14} />
            {label} ·{' '}
          </span>
          {timeString(at)}
          {item.size !== undefined && (
            <span className="transfer-mobile-size">{' · ' + fileSize(item.size)}</span>
          )}
        </small>
      </span>
      <span className="transfer-place">
        <FolderOpen size={16} />
        <span className="truncate">{place}</span>
      </span>
      <span className="transfer-size">{item.size !== undefined ? fileSize(item.size) : ''}</span>
      <span className="transfer-tail">
        {state === 'checking' ? (
          <RefreshCw size={15} className="spin" aria-label={status} />
        ) : (
          status && <span className="transfer-state">{status}</span>
        )}
        {!disabled && <ChevronRight size={16} />}
      </span>
    </button>
  )
}

export function Transfers({ lib, open }: { lib: Library; open: (i: FileItem) => void }) {
  const t = useT()
  const labels = {
    download: [ArrowDownToLine, t('下载', 'Download')],
    upload: [ArrowUpFromLine, t('上传', 'Upload')],
    send: [ArrowUpFromLine, t('已传输', 'Sent')],
    move: [FolderInput, t('移动', 'Move')],
    copy: [Copy, t('拷贝', 'Copy')],
  } as const
  if (!lib.history.length) return <Empty icon={ArrowUpDown}>{t('暂无传输记录', 'No transfers yet')}</Empty>
  return (
    <div className="transfers">
      {lib.history.map((entry) => {
        const item = lib.items.find((f) => f.id === entry.itemId)
        const [Symbol, label] = labels[entry.type]
        return (
          <TransferLine
            key={entry.id}
            item={item || { id: entry.id, name: entry.name, folder: false, changed: entry.date, parent: '' }}
            label={label}
            state={item ? 'present' : 'deleted'}
            icon={Symbol}
            at={entry.date}
            place={entry.place}
            open={item ? () => open(item) : undefined}
          />
        )
      })}
    </div>
  )
}

export function Settings({
  prefs,
  update,
  reset,
}: {
  prefs: Preferences
  update: (p: Partial<Preferences>) => void
  reset: () => void
}) {
  const t = useT()
  return (
    <div className="settings">
      <section>
        <h3>
          <Palette />
          {t('主题', 'Appearance')}
        </h3>
        <div className="theme-select">
          {(
            [
              { key: 'auto', label: t('跟随系统', 'System'), icon: Monitor },
              { key: 'light', label: t('浅色', 'Light'), icon: Sun },
              { key: 'dark', label: t('深色', 'Dark'), icon: Moon },
            ] as const
          ).map(({ key, label, icon: Icon }) => (
            <button key={key} aria-pressed={prefs.theme === key} onClick={() => update({ theme: key })}>
              <Icon size={19} />
              {label}
            </button>
          ))}
        </div>
        <div className="setting-row">
          <Languages />
          {t('语言', 'Language')}
          <SettingSelect
            label={t('语言', 'Language')}
            value={prefs.lang}
            change={(lang) => update({ lang: lang === 'zh' ? 'zh' : 'en', systemLanguage: false })}
            choices={[
              ['zh', '简体中文'],
              ['en', 'English'],
            ]}
          />
        </div>
        <div className="setting-row">
          <Download />
          {t('下载位置', 'Downloads')}
          {savePicker ? (
            <SettingSelect
              label={t('下载位置', 'Downloads')}
              value={prefs.askWhere ? 'ask' : 'auto'}
              change={(value) => update({ askWhere: value === 'ask' })}
              choices={[
                ['auto', t('浏览器默认', 'Browser default')],
                ['ask', t('每次询问', 'Ask each time')],
              ]}
            />
          ) : (
            <span className="muted">{t('浏览器默认', 'Browser default')}</span>
          )}
        </div>
      </section>
      <section className="about">
        <h3>
          <Clock3 />
          TailPool
        </h3>
        <p>
          {t(
            '当前为网页预览。设备、文件和操作记录只保存在此浏览器中，尚未连接真实的 Tailscale 设备。',
            'Web preview. Devices, files, and activity are stored in this browser only. Real Tailscale devices are not connected.',
          )}
        </p>
        <button onClick={reset}>
          <RefreshCw size={17} />
          {t('还原示例数据', 'Reset preview data')}
        </button>
      </section>
    </div>
  )
}
