import { pairPhoto, planPhotos } from './livePhotoPair'
import { MobileSelection, SelectionTitle } from '@/MobileSelection'
import {
  GlassTools,
  MobileNavigation,
  FileTools,
  TransferTools,
  RefreshButton,
  useGlassTheme,
} from '@/GlassUI'
import { InspectorPane } from './InspectorPane'
import { useFileCopy } from '@/useFileCopy'
import { useDesktopFiles } from './useDesktopFiles'
import { ServerResources } from './ServerResources'
import { useBrowseMemory } from './useBrowseMemory'
import { blank } from './currentClipboard'
import { Clipboard } from './Clipboard'
import { useCompactSidebar, HomeTools } from './controls'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  Activity,
  Send,
  House,
  ArrowUpDown,
  ArrowUpFromLine,
  ArrowUpToLine,
  Check,
  CheckCheck,
  CircleAlert,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ClipboardList,
  Copy,
  Scissors,
  Download,
  Ellipsis,
  Eye,
  FilePlus2,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Info,
  LayoutGrid,
  List,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings as Gear,
  Share,
  Star,
  StarOff,
  Trash2,
  X,
  CalendarDays,
  ArrowDownAZ,
  HardDrive,
  ListFilter,
} from 'lucide-react'
import {
  canRemove,
  canWrite,
  ancestors,
  relocate,
  occupied,
  topLevel,
  validDestination,
  children,
  allIn,
  deviceOf,
  isText,
  record,
  sorted,
  validName,
  freeName,
  uid,
} from './model'
import type { Library, FileItem, Preferences, Sort } from './model'
import { initialLibrary } from './fixtures'
import { assetURL, readLibrary, readPreferences, defaultPrefs, saveLibrary, download } from './storage'
import { useNarrow, Language, IconButton, Popup, SearchBar, anchor } from './controls'
import type { Translate, MenuAction, PopupState } from './controls'
import { useLocationMarker, DeviceList, DeviceNotice, Files, Settings, Transfers, Empty } from './Views'
import { moveVisible } from './useDeviceReorder'
import type { DeviceActions, ItemActions } from './Views'
import { Sheets } from './Sheets'
import type { Sheet } from './Sheets'

function hashPage() {
  return window.location.hash.slice(2)
}

export default function App({ initial, stored }: { initial: Library; stored: boolean }) {
  const narrow = useNarrow()
  const [lib, update] = useState(initial)
  const [prefs, setPrefs] = useState(readPreferences)
  const [url, route] = useState(hashPage)
  const [next, setNext] = useState('')
  const [monitor, showMonitor] = useState(false)
  const [collapsed, collapse] = useCompactSidebar()
  const [query, search] = useState('')
  const [clipDraft, setClipDraft] = useState(blank)
  const [popup, menu] = useState<PopupState>()
  const [sheet, show] = useState<Sheet>()
  const [snack, notify] = useState<{ msg: string; error: boolean }>()
  const [selection, select] = useState<string[] | null>(null)
  const [dragging, drag] = useState(false)
  const [working, work] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const snackId = useRef(0)
  const library = useRef(initial)
  const lastSave = useRef(Promise.resolve(stored))
  const first = lib.devices.find((d) => d.online)
  const t = useCallback<Translate>((zh, en) => (prefs.lang === 'zh' ? zh : en), [prefs.lang])
  const toast = useCallback((msg: string, error = false) => {
    clearTimeout(snackId.current)
    notify({ msg, error })
    snackId.current = window.setTimeout(() => notify(undefined), 2500)
  }, [])
  const marker = useLocationMarker()
  const closePopup = useCallback(() => menu(undefined), [])
  const config = (patch: Partial<Preferences>) => setPrefs((p) => ({ ...p, ...patch }))
  const remember = (data: Library) => {
    library.current = data
    update(data)
    lastSave.current = saveLibrary(data).then(
      () => true,
      () => {
        toast(
          t(
            '浏览器无法保存，更改仅在本次打开时有效',
            'Cannot save to browser storage. Changes are temporary.',
          ),
          true,
        )
        return false
      },
    )
  }
  const defaultPage = 'devices'
  const here = url || defaultPage
  const memory = useBrowseMemory(scroll, here, query, true)
  const close = () => show(undefined)
  function clear() {
    showMonitor(false)
    marker.locate('')
    select(null)
    search('')
    menu(undefined)
    show(undefined)
    drag(false)
    scroll.current?.scrollTo(0, 0)
  }
  const go = (page: string, forward = '', resume = false) => {
    const remembered = memory.leave(page || defaultPage, resume || !!forward || page === next)
    clear()
    search(remembered)
    setNext(forward)
    if (hashPage() !== page) {
      window.location.hash = '/' + page
      route(page)
    }
  }
  const change = useEffectEvent(() => {
    const page = hashPage()
    if (page === url) return
    const remembered = memory.leave(page || defaultPage, true)
    route(page)
    clear()
    search(remembered)
    setNext(here)
  })
  useEffect(() => {
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    if (!stored) toast('浏览器存储不可用，更改仅在本次打开时有效', true)
    return () => clearTimeout(snackId.current)
  }, [stored, toast])
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
    document.documentElement.lang = prefs.lang === 'zh' ? 'zh-CN' : 'en'
    document
      .querySelector('meta[name=theme-color]')
      ?.setAttribute(
        'content',
        prefs.theme === 'dark' ||
          (prefs.theme === 'auto' && matchMedia('(prefers-color-scheme:dark)').matches)
          ? '#161619'
          : '#f5f5f7',
      )
    try {
      localStorage.setItem('pf.settings', JSON.stringify(prefs))
    } catch {
      /* In-memory preferences still work. */
    }
  }, [prefs])
  const [view, id] = here.split('/')
  const chain = view === 'files' ? ancestors(lib, id) : []
  const device = view === 'files' ? deviceOf(lib, id) : undefined
  const folder =
    view === 'files' && chain.length > 1 ? lib.items.find((f) => f.id === id && f.folder) : undefined
  const isFiles = !!device?.online && (id === device.id || !!folder)
  const folders = useRef(new Map<string, string>())
  useEffect(() => {
    if (isFiles && device) folders.current.set(device.id, id)
  }, [device?.id, id, isFiles])
  const root = isFiles && !folder
  const offline = device && !device.online ? device : undefined
  const isHome =
    !offline && !isFiles && !['recent', 'favorites', 'clipboard', 'transfers', 'settings'].includes(view)
  const isRecent = view === 'recent',
    isSaved = view === 'favorites'
  const isSearchable = isFiles || isHome || isSaved || isRecent
  const write = isFiles && canWrite(lib, id)
  const canCut = (items: FileItem[]) => {
    const first = items[0] && deviceOf(lib, items[0].id)
    return (
      !!first &&
      items.every((i) => i.parent !== first.id && deviceOf(lib, i.id) === first) &&
      canRemove(lib, items)
    )
  }
  const filesClipboard = useFileCopy<FileItem>(
    t,
    toast,
    write && !root
      ? (items) => {
          const active = library.current
          const original = items.map((i) =>
            active.items.find((v) => i.id === v.id && i.changed === v.changed && !v.folder),
          )
          if (original.some((i) => !i)) return t('源文件已改变，请重新复制', 'Source changed. Copy it again.')
          const result = relocate(active, original as FileItem[], id, 'copy')
          if (result === active) return t('无法粘贴到此位置', 'Cannot paste here')
          remember(result)
          select(null)
          if (!q) marker.locate(result.items[active.items.length].id)
          return t('已粘贴 ' + items.length + ' 个文件', 'Pasted ' + items.length + ' files')
        }
      : undefined,
    {
      canCut,
      canPaste: (items) =>
        !!folder &&
        items.every((i) => deviceOf(lib, i.id)?.id === device?.id) &&
        validDestination(lib, items, id, 'move'),
      paste: (items) => {
        const active = library.current
        const originals = items.map((i) =>
          active.items.find(
            (v) => i.id === v.id && i.parent === v.parent && i.changed === v.changed && i.name === v.name,
          ),
        )
        if (originals.some((i) => !i))
          return toast(t('源项目已改变，请重新剪切', 'Source changed. Cut again.'))
        const roots = topLevel(active, originals as FileItem[])
        if (roots.some((i) => occupied(active, id, i.name)))
          return toast(t('已有同名项目，原项目已保留', 'Name already in use. Original kept.'))
        const result = relocate(active, roots, id, 'move')
        if (result === active) return toast(t('无法移到此位置', 'Cannot move here'))
        remember(result)
        select(null)
        if (!q) marker.locate(roots[0].id)
        toast(t('已移入 ', 'Moved to ') + folder?.name)
      },
    },
  )
  const q = query.trim().toLowerCase()
  const matches = (s: string) => s.toLowerCase().includes(q)
  const visibleDevices = lib.devices.filter((d) =>
    [d.name, d.address, d.machine, d.machine === 'mac' ? 'macos' : ''].some(matches),
  )
  const saved = lib.items.filter((f) => f.favorite)
  const recent = lib.recent.map((i) => lib.items.find((f) => f.id === i)).filter((f): f is FileItem => !!f)
  const found = isFiles ? (q ? allIn(lib, id) : children(lib, id)) : isRecent ? recent : saved
  const entries = sorted(
    found.filter((i) => matches(i.name)),
    prefs.sort,
  )
  const filesAndFolders = entries.filter((f) => !root || !!q || f.folder)
  const loose = entries.filter((f) => root && !q && !f.folder)
  const current = selection ? lib.items.filter((i) => selection.includes(i.id)) : []
  const selecting = selection !== null
  const showLoose = root && !q && !selecting && loose.length > 0
  const onScreen = selecting ? entries : filesAndFolders
  const layout = prefs.view ?? (root && !narrow ? 'grid' : 'list')
  const homeTitle = t('我的设备', 'My devices')
  const pageTitle = offline
    ? offline.name
    : isFiles
      ? folder?.name || device!.name
      : isHome
        ? homeTitle
        : isSaved
          ? t('我的收藏', 'Favorites')
          : isRecent
            ? t('最近使用', 'Recents')
            : view === 'clipboard'
              ? t('快速剪贴板', 'Quick clipboard')
              : view === 'transfers'
                ? t('传输记录', 'Transfers')
                : t('设置', 'Settings')
  const title = selecting ? t('已选 ' + current.length + ' 项', current.length + ' selected') : pageTitle
  useEffect(() => {
    document.title = pageTitle + ' · TailPool'
  }, [pageTitle])
  const changeQuery = (s: string) => {
    search(s)
    select(null)
    scroll.current?.scrollTo(0, 0)
  }
  const up = () => go(memory.parent(folder ? 'files/' + folder.parent : 'devices'), here)
  async function refresh() {
    if (working) return
    work(true)
    // Preserve any changes made while an IndexedDB read is in flight.
    const before = library.current
    const saved = await lastSave.current
    const snapshot = saved ? await readLibrary() : null
    work(false)
    if (library.current !== before) return
    if (!snapshot?.stored)
      return toast(t('无法刷新，已保留当前更改', 'Refresh failed. Current changes are preserved.'), true)
    library.current = snapshot.lib
    update(snapshot.lib)
    select(null)
    if (!offline) toast(t('已刷新', 'Refreshed'))
  }
  function apply(data: Library, msg?: string) {
    if (data !== lib) remember(data)
    if (sheet?.kind === 'add' || sheet?.kind === 'newFolder' || sheet?.kind === 'newText') search('')
    close()
    select(null)
    if (msg) toast(msg)
  }
  function reset() {
    setClipDraft(blank)
    apply(initialLibrary(), t('已还原示例数据', 'Preview reset'))
    config({ ...defaultPrefs, view: undefined })
    collapse(false)
    go('')
    memory.reset()
  }
  function toggleSelect(i: FileItem) {
    select((prev) => (prev?.includes(i.id) ? prev.filter((id) => id !== i.id) : [...(prev || []), i.id]))
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (sheet || popup || e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]'))
        return
      if (e.key === 'Escape') {
        select(null)
        changeQuery('')
        return
      }
      if (e.target instanceof HTMLInputElement) return
      if ((isFiles || isRecent || isSaved) && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        select(entries.map((i) => i.id))
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && canRemove(lib, current)) {
        e.preventDefault()
        show({ kind: 'delete', items: current })
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function favorite(i: FileItem) {
    remember({ ...lib, items: lib.items.map((x) => (x.id === i.id ? { ...x, favorite: !x.favorite } : x)) })
    toast(i.favorite ? t('已取消收藏', 'Favorite removed') : t('已收藏', 'Added to favorites'))
  }
  async function saveFiles(files: FileItem[]) {
    if (!files.length) return
    try {
      await download(lib, files, prefs.askWhere)
      remember(record(library.current, files, 'download', t('此设备', 'This device')))
      select(null)
      toast(t('已提交下载', 'Download requested'))
    } catch (err) {
      if ((err as Error).name !== 'AbortError')
        toast(
          (err as Error).message === 'Too large'
            ? t('请分批下载，每批不超过 256 MB', 'Download in batches of up to 256 MB')
            : t('下载失败', 'Download failed'),
          true,
        )
    }
  }
  async function upload(files: File[], parent = id) {
    if (!files.length || !canWrite(lib, parent)) return
    if (files.some((f) => !validName(f.name)))
      return toast(t('文件名包含不支持的字符', 'Unsupported file name'), true)
    const signal = new AbortController().signal
    const prepared: File[] = []
    try {
      for (const { file, movie, name } of await planPhotos(files, signal)) {
        prepared.push(movie ? await pairPhoto(file, movie, name, signal) : file)
      }
    } catch {
      return toast(t('无法读取文件，请重新选择', 'Unable to read the selected files'), true)
    }
    const current = library.current
    if (!canWrite(current, parent)) return
    const data = { ...current, items: [...current.items] }
    const added = prepared.map((f) => {
      const item = {
        id: uid(),
        parent,
        name: freeName(data, parent, f.name),
        folder: false,
        changed: f.lastModified || Date.now(),
        size: f.size,
        blob: f,
      }
      data.items.unshift(item)
      return item
    })
    data.recent = [...added.map((i) => i.id), ...data.recent].slice(0, 100)
    apply(
      record(data, added, 'upload'),
      t('已导入 ' + added.length + ' 个文件', added.length + ' files imported'),
    )
    changeQuery('')
  }
  const openFile = (item: FileItem) => {
    if (item.folder) {
      const target = 'files/' + item.id
      go(target)
      if (isSaved || isRecent || q) memory.rememberOrigin(target)
      return
    }
    remember({ ...lib, recent: [item.id, ...lib.recent.filter((key) => key !== item.id)].slice(0, 100) })
    show({ kind: 'preview', item })
  }
  const deviceActions: DeviceActions = {
    reorder: (ids) => remember({ ...lib, devices: moveVisible(lib.devices, ids) }),
    open: (d) => {
      if (!d.online) return go('files/' + d.id)
      const saved = device?.id !== d.id && folders.current.get(d.id)
      const folderId = saved && deviceOf(lib, saved)?.id === d.id ? saved : d.id
      go('files/' + folderId, '', folderId !== d.id)
    },
    dismissMenu: closePopup,
    rename: (d) => show({ kind: 'renameDevice', device: d }),
    remove: (d) => show({ kind: 'forget', device: d }),
    menu(d, pt, compact) {
      const items: MenuAction[] = [
        {
          icon: Info,
          label: t('设备信息', 'Device details'),
          run: () => show({ kind: 'device', device: d }),
        },
        {
          icon: Pencil,
          label: t('编辑名称', 'Edit name'),
          run: () => deviceActions.rename(d),
        },
      ]
      if (d.id !== lib.devices[0]?.id)
        items.push({
          icon: ArrowUpToLine,
          label: t('移到首位', 'Move to top'),
          run: () => remember({ ...lib, devices: [d, ...lib.devices.filter((x) => x.id !== d.id)] }),
        })
      if (isHome)
        items.push({
          icon: prefs.homeList ? LayoutGrid : List,
          label: prefs.homeList ? t('卡片视图', 'Card view') : t('列表视图', 'List view'),
          run: () => config({ homeList: !prefs.homeList }),
        })
      items.push({
        icon: Trash2,
        danger: true,
        label: t('移除设备', 'Remove device'),
        group: true,
        run: () => deviceActions.remove(d),
      })
      menu({ ...pt, items, floating: compact })
    },
  }
  const itemActions: ItemActions = {
    located: marker.located,
    open: openFile,
    select: toggleSelect,
    locate: (parent) => go('files/' + parent),
    focused: popup?.focus,
    swipe(item, pt) {
      const choices: MenuAction[] = [
        {
          icon: Ellipsis,
          tone: 'more',
          label: t('更多', 'More'),
          run: () => itemActions.menu(item, pt, false),
        },
        {
          icon: item.favorite ? StarOff : Star,
          tone: 'favorite',
          label: item.favorite ? t('取消收藏', 'Unfavorite') : t('收藏', 'Favorite'),
          run: () => favorite(item),
        },
      ]
      if (canRemove(lib, [item]))
        choices.push({
          icon: Trash2,
          tone: 'delete',
          label: t('删除', 'Delete'),
          run: () => show({ kind: 'delete', items: [item] }),
        })
      return choices
    },
    menu(item, pt, compact) {
      const readOnly = !canWrite(lib, item.id)
      const items: MenuAction[] = [
        {
          label: item.folder ? t('打开', 'Open') : t('预览', 'Preview'),
          icon: item.folder ? FolderOpen : Eye,
          run: () => openFile(item),
        },
        { label: t('下载', 'Download'), icon: Download, run: () => saveFiles([item]) },
        ...filesClipboard.actionsFor(item),
        {
          label: item.favorite ? t('取消收藏', 'Remove favorite') : t('收藏', 'Add favorite'),
          icon: item.favorite ? StarOff : Star,
          run: () => favorite(item),
        },
      ]
      if (!item.folder)
        items.push({
          label: t('分享', 'Share'),
          icon: Share,
          run: () => show({ kind: 'share', item }),
        })
      if (!item.folder)
        items.push({
          label: t('传输', 'Transfer'),
          icon: Send,
          run: () => show({ kind: 'send', items: [item] }),
        })
      if (!readOnly && isText(item))
        items.push({ label: t('编辑', 'Edit'), icon: Pencil, run: () => show({ kind: 'edit', item }) })
      if (!compact) {
        items.push({
          label: t('拷贝到', 'Copy to'),
          icon: Copy,
          group: true,
          run: () => show({ kind: 'copy', items: [item] }),
        })
        if (canRemove(lib, [item]))
          items.push({
            label: t('移动到', 'Move to'),
            icon: FolderInput,
            run: () => show({ kind: 'move', items: [item] }),
          })
      }
      if (!readOnly && (!compact || !isText(item)))
        items.push({ label: t('重命名', 'Rename'), icon: Pencil, run: () => show({ kind: 'rename', item }) })
      if (compact)
        items.push({
          label: t('更多操作', 'More actions'),
          icon: Ellipsis,
          run: () => itemActions.menu(item, pt, false),
        })
      else
        items.push({ label: t('详细信息', 'Details'), icon: Info, run: () => show({ kind: 'info', item }) })
      if (canRemove(lib, [item]))
        items.push({
          label: t('删除', 'Delete'),
          icon: Trash2,
          danger: true,
          group: true,
          run: () => show({ kind: 'delete', items: [item] }),
        })
      else if (!compact)
        items.push({
          label: t('删除', 'Delete'),
          icon: Trash2,
          disabled: true,
          group: true,
          hint: t('只读', 'Read only'),
          run: () => {},
        })
      menu({ ...pt, items, floating: compact, focus: item.id })
    },
  }
  const createActions: MenuAction[] = root
    ? [
        {
          icon: FolderPlus,
          label: t('新建共享文件夹', 'New shared folder'),
          run: () => show({ kind: 'newFolder', parent: id }),
        },
      ]
    : [
        {
          icon: ArrowUpFromLine,
          label: t('上传文件', 'Upload files'),
          run: () => fileInput.current?.click(),
        },
        {
          icon: FilePlus2,
          label: t('新建文件', 'New file'),
          run: () => show({ kind: 'newText', parent: id }),
        },
        {
          icon: FolderPlus,
          label: t('新建文件夹', 'New folder'),
          run: () => show({ kind: 'newFolder', parent: id }),
        },
      ]
  createActions.push(...filesClipboard.actions)
  const sortBy: MenuAction[] = (
    [
      ['default', ListFilter, t('默认顺序', 'Default order')],
      ['name', ArrowDownAZ, t('名称', 'Name')],
      ['date', CalendarDays, t('修改时间', 'Date modified')],
      ['size', HardDrive, t('大小', 'Size')],
    ] as const
  ).map(([key, icon, label]) => ({
    label,
    icon,
    active: prefs.sort === key,
    run: () => config({ sort: key as Sort }),
  }))
  function more() {
    const items: MenuAction[] = [{ icon: ListChecks, label: t('选择', 'Select'), run: () => select([]) }]
    if (root && narrow)
      items.push({ label: t('资源监控', 'Resource monitor'), icon: Activity, run: () => showMonitor(true) })
    if (write && narrow) items.push(...createActions.map((e, i) => ({ ...e, group: i === 0 })))
    else if (narrow) items.push(...filesClipboard.actions)
    if (device && (!narrow || root))
      items.push({
        icon: Info,
        label: t('设备信息', 'Device details'),
        group: true,
        run: () => show({ kind: 'device', device }),
      })
    return items
  }
  const links = [
    { icon: House, route: 'devices', name: t('首页', 'Home') },
    { icon: Clock3, route: 'recent', name: t('最近使用', 'Recents') },
    { icon: Star, route: 'favorites', name: t('我的收藏', 'Favorites') },
    { icon: ClipboardList, route: 'clipboard', name: t('快速剪贴板', 'Quick clipboard') },
    { icon: ArrowUpDown, route: 'transfers', name: t('传输记录', 'Transfers') },
  ]
  useGlassTheme(prefs.theme)
  const tabs = [
    { icon: Server, route: 'devices', name: t('设备', 'Devices') },
    ...links.slice(2),
    { icon: Gear, route: 'settings', name: t('设置', 'Settings') },
  ]
  const sidebar = (
    <aside className="side">
      <button
        className="brand"
        aria-label="TailPool"
        title={collapsed ? t('我的设备', 'My devices') : undefined}
        onClick={() => go('devices')}
      >
        <img src={assetURL('/brand.png')} alt="" />
        {!collapsed && 'TailPool'}
      </button>
      <nav className="side-nav" aria-label={t('资源库', 'Library')}>
        {links.map((l) => (
          <button
            aria-label={l.name}
            title={collapsed ? l.name : undefined}
            className={l.route === view ? 'active' : ''}
            key={l.route}
            onClick={() => go(l.route)}
          >
            <l.icon size={20} strokeWidth={1.85} />
            {!collapsed && l.name}
          </button>
        ))}
      </nav>
      <div className="devices-heading">
        <button onClick={() => go('devices')}>{homeTitle}</button>
        <div className="side-controls">
          <IconButton
            icon={RefreshCw}
            label={t('刷新设备', 'Refresh devices')}
            size={15}
            onClick={refresh}
            className={working ? 'spin' : ''}
          />
          <IconButton
            icon={Plus}
            label={t('添加设备', 'Add device')}
            size={20}
            onClick={() => show({ kind: 'add' })}
          />
        </div>
      </div>
      <div className="side-scroll">
        <DeviceList devices={lib.devices} active={device?.id} actions={deviceActions} side />
      </div>
      <div className="side-footer">
        <button
          aria-label={t('设置', 'Settings')}
          title={collapsed ? t('设置', 'Settings') : undefined}
          className={'settings-btn ' + (view === 'settings' ? 'active' : '')}
          onClick={() => go('settings')}
        >
          <Gear size={21} />
          {!collapsed && t('设置', 'Settings')}
        </button>
        <IconButton
          label={collapsed ? t('展开侧栏', 'Expand sidebar') : t('折叠侧栏', 'Collapse sidebar')}
          aria-expanded={!collapsed}
          icon={collapsed ? PanelLeftOpen : PanelLeftClose}
          size={19}
          onClick={() => collapse(!collapsed)}
        />
      </div>
    </aside>
  )
  const mobileTabs = (
    <MobileNavigation
      tabs={tabs.map((item) => ({ ...item, id: item.route }))}
      label={t('主导航', 'Main navigation')}
      value={offline || isFiles || isHome || isRecent ? 'devices' : view}
      go={(tab) => go(memory.mobileTarget(tab), '', tab === 'devices')}
    />
  )
  const addDevice = (
    <IconButton
      glassSize="md"
      icon={Plus}
      size={25}
      label={t('添加设备', 'Add device')}
      onClick={() => show({ kind: 'add' })}
    />
  )
  const searchBar = isSearchable && (
    <SearchBar
      create={!narrow && write ? createActions : undefined}
      key={here}
      value={query}
      onChange={changeQuery}
      placeholder={t('搜索', 'Search')}
    />
  )
  function changeView(view: 'list' | 'grid') {
    if (layout === view) return
    memory.reflow()
    config({ view })
  }
  const displayActions = (
    <FileTools
      previewPane={prefs.previewPane}
      onPreviewPane={() => config({ previewPane: !prefs.previewPane })}
      t={t}
      narrow={narrow}
      view={layout}
      change={changeView}
      actions={more()}
      refresh={isFiles ? refresh : undefined}
      sort={sortBy}
      onSort={(e) => menu({ ...anchor(e), items: sortBy })}
    />
  )
  const transferTools = (
    <TransferTools
      t={t}
      refresh={refresh}
      clear={lib.history.length ? () => show({ kind: 'clearTransfers' }) : undefined}
    />
  )
  const mobileHeader = (
    <header className={'mobile-head ' + (isHome ? 'home-head' : view === 'settings' ? 'settings-head' : '')}>
      {selecting && <SelectionTitle count={current.length} items={entries} select={select} />}
      {!isHome && !selecting && (
        <div className="mobile-title">
          <div className="mobile-leading">
            {offline || isFiles || isRecent ? (
              <IconButton
                label={t('返回', 'Back')}
                icon={ChevronLeft}
                size={25}
                className="pf-back"
                glassSize="md"
                onClick={up}
              />
            ) : null}
            {searchBar}
          </div>
          <h1 className="truncate">{title}</h1>
          {(isFiles || isSaved || isRecent) && displayActions}
          {view === 'transfers' && transferTools}
        </div>
      )}
      {!selecting && isHome && (
        <div className="mobile-search">
          {searchBar}
          <HomeTools
            refresh={refresh}
            list={prefs.homeList}
            toggle={() => config({ homeList: !prefs.homeList })}
          >
            {addDevice}
          </HomeTools>
        </div>
      )}
    </header>
  )
  const desktopHeader = (
    <header className="desktop-head">
      <GlassTools label={t('浏览历史', 'Browse history')}>
        <IconButton icon={ChevronLeft} size={21} label={t('返回', 'Back')} disabled={isHome} onClick={up} />
        <IconButton
          icon={ChevronRight}
          size={21}
          label={t('前进', 'Forward')}
          disabled={!next}
          onClick={() => go(next)}
        />
      </GlassTools>
      <div className="crumbs">
        {isFiles && device ? (
          chain.map((part, index) => (
            <span key={part.id} className={index === chain.length - 1 ? 'last' : ''}>
              {index !== 0 && <ChevronRight size={15} />}
              {index === chain.length - 1 ? (
                <h1 className="truncate">{part.name}</h1>
              ) : (
                <button className="truncate" onClick={() => go('files/' + part.id)}>
                  {part.name}
                </button>
              )}
              {root && (
                <IconButton
                  label={t('设备选项', 'Device options')}
                  size={17}
                  icon={ChevronDown}
                  onClick={(e) => deviceActions.menu(device, anchor(e), false)}
                />
              )}
            </span>
          ))
        ) : (
          <h1 className="truncate">{pageTitle}</h1>
        )}
      </div>
      <div className="head-commands">
        {searchBar}
        {isHome && (
          <>
            <RefreshButton label={t('刷新', 'Refresh')} refresh={refresh} />
            {addDevice}
          </>
        )}
        {(isFiles || isSaved || isRecent) && displayActions}
        {view === 'transfers' && transferTools}
      </div>
    </header>
  )
  const selectionBar = narrow ? (
    <MobileSelection
      items={current}
      done={() => select(null)}
      favorite={(items) => {
        const chosen = new Set(items.map((i) => i.id))
        const value = !items.every((i) => i.favorite)
        remember({ ...lib, items: lib.items.map((i) => (chosen.has(i.id) ? { ...i, favorite: value } : i)) })
        return true
      }}
      download={saveFiles}
      copy={filesClipboard.shortcuts.copy}
      cut={canCut(current) ? filesClipboard.cut : undefined}
      transfer={(items) => show({ kind: 'send', items })}
      remove={canRemove(lib, current) ? (items) => show({ kind: 'delete', items }) : undefined}
    />
  ) : (
    <div className="selection">
      <GlassTools compact label={t('选择', 'Selection')}>
        <IconButton
          label={t('全选', 'Select all')}
          icon={CheckCheck}
          onClick={() => select(current.length === entries.length ? [] : entries.map((i) => i.id))}
        />
        {!narrow && <span className="selected-count">{title}</span>}
        <IconButton label={t('完成', 'Done')} icon={X} onClick={() => select(null)} />
      </GlassTools>
      <GlassTools compact label={t('所选项目', 'Selected items')}>
        <IconButton
          label={t('下载', 'Download')}
          icon={Download}
          disabled={!current.length}
          onClick={() => saveFiles(current)}
        />
        <IconButton
          label={t('拷贝到', 'Copy to')}
          icon={Copy}
          disabled={!current.length}
          onClick={() => show({ kind: 'copy', items: current })}
        />
        {canCut(current) && (
          <IconButton
            label={t('剪切', 'Cut')}
            icon={Scissors}
            onClick={() => {
              if (filesClipboard.cut(current)) select(null)
            }}
          />
        )}
        <IconButton
          label={t('移动到', 'Move to')}
          icon={FolderInput}
          disabled={!canRemove(lib, current)}
          onClick={() => show({ kind: 'move', items: current })}
        />
        <IconButton
          label={t('删除', 'Delete')}
          className="red"
          icon={Trash2}
          disabled={!canRemove(lib, current)}
          onClick={() => show({ kind: 'delete', items: current })}
        />
        {!!current.length && current.every((i) => !i.folder) && (
          <IconButton
            label={t('传输', 'Transfer')}
            icon={Send}
            onClick={() => show({ kind: 'send', items: current })}
          />
        )}
      </GlassTools>
    </div>
  )
  const browser = useDesktopFiles({
    ...filesClipboard.shortcuts,
    scroll,
    previewPane: prefs.previewPane,
    scope: isFiles || isRecent || isSaved ? here + '?' + q : undefined,
    narrow,
    heldRow: popup?.floating ? popup.source : undefined,
    closeMenu: closePopup,
    canDrag: (items) => canRemove(lib, items),
    items: entries,
    selected: selection,
    select,
    open: openFile,
    canMove: (items, target) => validDestination(lib, items, target.id, 'move'),
    move: (items, target) => {
      const next = relocate(lib, items, target.id, 'move')
      if (next !== lib) apply(next, t('已移入 ', 'Moved to ') + target.name)
    },
    remove: (items) => {
      if (canRemove(lib, items)) show({ kind: 'delete', items })
    },
  })
  const inspected = browser.item
  const folderContents = useMemo(() => {
    const groups = new Map<string, FileItem[]>()
    for (const file of sorted(
      lib.items.filter((i) => !i.folder),
      prefs.sort,
    )) {
      const group = groups.get(file.parent)
      if (!group) groups.set(file.parent, [file])
      else if (group.length < 3) group.push(file)
    }
    return groups
  }, [lib.items, prefs.sort])
  const viewProps = {
    lib,
    folderContents,
    actions: { ...itemActions, ...browser.actions, isCut: filesClipboard.isCut },
    selecting,
    selected: selection || [],
    narrow,
  }
  const emptyMsg = q
    ? t('没有匹配的项目', 'No results')
    : isSaved
      ? t('暂无收藏', 'No favorites yet')
      : isRecent
        ? t('暂无最近文件', 'No recent files')
        : t('此文件夹为空', 'This folder is empty')
  const fileView = (
    <>
      {!narrow && root && (
        <div className="section-heading">
          <h2>{t('共享文件夹', 'Shared folders')}</h2>
        </div>
      )}
      {q && !narrow && isFiles && visibleDevices.length > 0 && (
        <DeviceList devices={visibleDevices} actions={deviceActions} />
      )}
      {onScreen.length ? (
        <Files
          {...viewProps}
          items={onScreen}
          layout={layout}
          type={q || isSaved || isRecent ? 'location' : root ? 'shares' : 'normal'}
        />
      ) : (
        !showLoose &&
        !(q && !narrow && isFiles && visibleDevices.length) && (
          <Empty icon={q ? Search : isSaved ? Star : FolderOpen}>{emptyMsg}</Empty>
        )
      )}

      {showLoose && (
        <>
          {narrow && (
            <div className="section-heading loose-heading">
              <h2>{t('文件', 'Files')}</h2>
            </div>
          )}
          <Files {...viewProps} items={loose} layout="list" />
        </>
      )}
    </>
  )
  return (
    <Language.Provider value={t}>
      <div className={'app ' + (narrow ? 'narrow' : 'wide') + (collapsed ? ' collapsed' : '')}>
        {!narrow && sidebar}
        <main
          className={'workspace ' + (dragging ? 'drop-zone' : '')}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault()
              if (write && !root) drag(true)
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            drag(false)
            if (write && !root) upload(Array.from(e.dataTransfer.files))
          }}
        >
          {narrow ? mobileHeader : desktopHeader}
          <div
            className={
              'browser-area' +
              (browser.paneVisible ? ' has-preview' : '') +
              (selecting ? ' has-selection' : '')
            }
          >
            <div className="browse-column">
              <div className="browse-scroll" ref={scroll} onContextMenu={filesClipboard.context(menu)}>
                <div className="content" key={here}>
                  {offline ? (
                    <DeviceNotice device={offline} busy={working} retry={refresh} />
                  ) : isHome ? (
                    <DeviceList devices={visibleDevices} list={prefs.homeList} actions={deviceActions} />
                  ) : view === 'settings' ? (
                    <Settings prefs={prefs} update={config} reset={() => show({ kind: 'reset' })} />
                  ) : view === 'clipboard' ? (
                    <Clipboard
                      entry={clipDraft}
                      setEntry={setClipDraft}
                      host={first?.name || 'TailPool'}
                      toast={toast}
                    />
                  ) : view === 'transfers' ? (
                    <Transfers
                      lib={lib}
                      open={(item) => {
                        const source = deviceOf(lib, item.id)
                        if (source && !source.online) return deviceActions.open(source)
                        go('files/' + item.parent)
                        marker.locate(item.id)
                      }}
                    />
                  ) : (
                    fileView
                  )}
                </div>
              </div>
              {root && !q && !narrow && !selecting && <ServerResources />}
            </div>
            {browser.paneVisible && (
              <InspectorPane
                item={
                  inspected && {
                    ...inspected,
                    count: inspected.folder ? children(lib, inspected.id).length : undefined,
                    readOnly: !canWrite(lib, inspected.id),
                    locationName: ancestors(lib, inspected.parent)
                      .map((i) => i.name)
                      .join(' / '),
                  }
                }
                selectedCount={current.length}
                open={openFile}
                download={(item) => void saveFiles([item])}
              />
            )}
          </div>
          {selecting ? selectionBar : narrow && mobileTabs}
          {dragging && (
            <div className="drop-mask">
              <ArrowUpFromLine size={38} />
              {t('松开以上传到', 'Drop to import to ')} {pageTitle}
            </div>
          )}
        </main>
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          aria-label={t('选择本地文件', 'Choose local files')}
          onChange={(e) => {
            upload(Array.from(e.currentTarget.files || []))
            e.currentTarget.value = ''
          }}
        />
        {popup && <Popup menu={popup} close={closePopup} />}
        {sheet && (
          <Sheets
            key={sheet.kind === 'edit' ? 'preview' : sheet.kind}
            sheet={sheet}
            lib={lib}
            show={show}
            close={close}
            apply={apply}
            favorite={favorite}
            reset={reset}
            go={go}
            download={saveFiles}
          />
        )}
        {monitor && narrow && root && <ServerResources close={() => showMonitor(false)} />}
        {snack && !sheet && (
          <div role="status" className="toast glass">
            {snack.error ? <CircleAlert size={17} className="red" /> : <Check size={17} />}
            {snack.msg}
          </div>
        )}
      </div>
    </Language.Provider>
  )
}
