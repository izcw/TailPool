import { clearPhotos } from '../photoCache'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { MobileSelection, SelectionTitle } from '@/MobileSelection'
import {
  GlassTools,
  MobileNavigation,
  FileTools,
  TransferTools,
  RefreshButton,
  useGlassTheme,
} from '@/GlassUI'
import { InspectorPane } from '../InspectorPane'
import { useFileCopy } from '@/useFileCopy'
import { useDesktopFiles } from '../useDesktopFiles'
import { ServerResources } from '../ServerResources'
import { DeviceIcon } from './DeviceIcon'
import { DeviceVisit } from './DeviceVisit'
import { useBrowseMemory } from '../useBrowseMemory'
import { blank } from '../currentClipboard'
import { Clipboard } from '../Clipboard'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  Activity,
  House,
  CheckCheck,
  StarOff,
  ArrowUpDown,
  ArrowUpFromLine,
  ListChecks,
  Copy,
  Scissors,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Clock3,
  ClipboardList,
  FolderOpen,
  FolderPlus,
  ArchiveRestore,
  TextCursorInput,
  FilePlus2,
  HardDrive,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  Settings,
  Star,
  X,
  ArrowDownAZ,
  Share2,
  Trash2,
  SlidersHorizontal,
} from 'lucide-react'
import {
  useCompactSidebar,
  ClearTransfers,
  HomeTools,
  anchor,
  IconButton,
  Modal,
  Popup,
  SearchBar,
  useNarrow,
  useT,
} from '../controls'
import type { MenuAction, PopupState } from '../controls'
import { TransferLine, useLocationMarker, DeviceList, DeviceNotice, Empty, Files } from '../Views'
import { FolderArt } from '../Art'
import { sorted, validName, isText } from '../model'
import type { FileItem, Library, Layout, Sort } from '../model'
import { readPreferences } from '../storage'
import { ApiError, request, params, message, address } from './api'
import { uploadTree, dropped, type Batch } from './DirectoryUpload'
import { FolderUp, Pause, Play, ListOrdered } from 'lucide-react'
import { UploadSummary, type Progress, type UploadReport } from './UploadBatch'
import type { Status, DriveShare, Page, RecentPage, Peer, RemoteEntry } from './api'
import type { Desk } from './Panel'
import { Recovery } from './Recovery'
import { NewShare, useSharePicker } from './NewShare'
import { useUpdates } from './Security'
import { Appearance } from './Appearance'
import { useNetwork } from './Network'
import { useTransferChecks, storedTransfers, logKey } from './Transfers'
import type { Transfer } from './Transfers'
import { transferBase } from './Transfers'
import { TransferSheet, type SentFile } from './TransferSheet'
import type { Roster } from './api'
import { canRelocate, folderUrl, liveItem, useItems } from './Items'
import type { LiveItem } from './Items'
export type { LiveItem } from './Items'

type NewItem = 'folder' | 'file'
type Props = {
  folders: Map<string, string>
  status: Status
  refresh: () => void
  desk?: Desk
  peer?: Peer
  base: string
  selectPeer: (p?: Peer, route?: string, connection?: Status) => void
  lost?: string
}
function fromPath(v: string) {
  try {
    return decodeURIComponent(v)
  } catch {
    return ''
  }
}
function routeName() {
  return location.hash.startsWith('#/') ? location.hash.slice(2).split('?')[0] || 'devices' : 'devices'
}
export function Drive({ folders, status, refresh, base, desk, peer, selectPeer, lost }: Props) {
  const t = useT(),
    narrow = useNarrow()
  const owner = !peer ? desk : undefined
  const update = useUpdates(!!desk)
  const deviceKey = peer?.id || 'host'
  const [route, setRoute] = useState(() => routeName())
  const [forward, next] = useState<string>()
  const [prefs, settings] = useState(() => {
    const defaults = readPreferences()
    const saved = desk?.state.appearance
    if (!saved?.theme || !saved.language) return defaults
    return {
      ...defaults,
      theme: saved.theme,
      systemLanguage: saved.language === 'auto',
      lang:
        saved.language === 'auto'
          ? navigator.language.startsWith('zh')
            ? ('zh' as const)
            : ('en' as const)
          : saved.language,
    }
  })
  function updateAppearance(value: typeof prefs) {
    settings(value)
    if (desk) void desk.appearance(value.theme, value.systemLanguage ? 'auto' : value.lang)
  }
  const [selection, select] = useState<string[] | null>(null)
  const [monitor, showMonitor] = useState(false)
  const [collapsed, collapse] = useCompactSidebar()
  const [query, search] = useState('')
  const [clipDraft, setClipDraft] = useState(blank)
  const [page, setPage] = useState<Page>()
  const [latest, setLatest] = useState<RecentPage>()
  const [latestError, failLatest] = useState('')
  const [loading, load] = useState(false)
  const [error, fail] = useState('')
  const [generation, reload] = useState(0)
  const [popup, menu] = useState<PopupState>()
  const [create, setCreate] = useState<{ kind: NewItem; root: string }>()
  const [name, type] = useState('')
  const [making, make] = useState(false)
  const [formError, formFail] = useState('')
  const { picker: newShare, start: addShare, close: cancelShare } = useSharePicker(!!owner)
  const queue = useRef<Batch[]>([])
  const [waiting, updateQueue] = useState<Batch[]>([])
  const [retryBatch, retry] = useState<Batch>()
  const [tasks, manage] = useState(false)
  const pauseUpload = useRef<() => void>(() => {})
  const wake = useRef<(() => void) | undefined>(undefined)
  const [paused, markPaused] = useState(false)
  function resume() {
    wake.current?.()
    wake.current = undefined
    markPaused(false)
  }
  const [progress, advance] = useState<Progress>()
  const [uploadReport, reportUpload] = useState<UploadReport>()
  const [browserSave, showBrowserSave] = useState<Transfer>()
  const [outgoing, pickReceiver] = useState<LiveItem[]>()
  const [history, record] = useState<Transfer[]>(storedTransfers)
  const [confirmClear, askClear] = useState(false)
  const marker = useLocationMarker()
  const [snack, notify] = useState('')
  const [dragging, drag] = useState(false)
  const { section, id, parts } = useMemo(() => {
    const [section, id, ...encoded] = route.split('/')
    return { section, id, parts: encoded.map(fromPath) }
  }, [route])
  const path = parts.join('/')
  const share = section === 'files' ? status.shares.find((s) => s.id === id) : undefined
  const devices = section === 'devices'
  const saved = section === 'favorites'
  const recent = section === 'recent'
  const transfers = section === 'transfers'
  const checks = useTransferChecks(history, transfers, !!desk, generation)
  const clipboard = section === 'clipboard'
  const config = section === 'settings'
  const visiting = section === 'device'
  const hasTrash = status.recovery && !status.restricted && status.shares.some((s) => s.edit && s.upload)
  const trash = section === 'trash' && hasTrash
  const root =
    !trash && !visiting && !devices && !share && !saved && !recent && !transfers && !clipboard && !config
  const files = !!share || root || saved || recent
  const input = useRef<HTMLInputElement>(null)
  const target = useRef<{ id: string; path: string } | undefined>(undefined)
  const scroll = useRef<HTMLDivElement>(null)
  const memory = useBrowseMemory(scroll, route, query, share ? !!page : !recent || !!latest)
  const listing = useRef('')
  const access = JSON.stringify([
    base,
    status.restricted,
    status.shares.map((s) => [s.id, s.edit, s.upload, s.available]),
  ])
  const recentPages = useMemo(() => new Map<string, { at: number; page: Page }>(), [access, generation])
  const peeks = useMemo(() => new Map<string, { at: number; items: RemoteEntry[] }>(), [access, generation])
  const nextPage = useRef<HTMLButtonElement>(null)
  const moreRequest = useRef<AbortController | undefined>(undefined)
  const transfer = useRef<AbortController | undefined>(undefined)
  const to = useRef(0)
  const folderViewKey = share ? 'tailpool.folder.' + base + '/' + route : ''
  const [displayEpoch, redraw] = useState(0)
  const localView = useMemo(() => {
    if (!folderViewKey) return
    try {
      const stored = JSON.parse(localStorage.getItem(folderViewKey) || '{}')
      return {
        view: stored.view === 'grid' || stored.view === 'list' ? (stored.view as Layout) : undefined,
        sort: ['name', 'size', 'date', 'default'].includes(stored.sort) ? (stored.sort as Sort) : undefined,
      }
    } catch {
      return
    }
  }, [folderViewKey, displayEpoch])
  function rememberView(change: { sort?: Sort; view?: Layout }) {
    if (!folderViewKey) return
    try {
      localStorage.setItem(folderViewKey, JSON.stringify({ ...localView, ...change }))
      redraw((n) => n + 1)
    } catch {
      /*Global preferences still work.*/
    }
  }
  const order = localView?.sort ?? prefs.sort
  const view = localView?.view ?? prefs.view ?? (!narrow && root ? 'grid' : 'list')
  const active = files && !saved && !recent ? 'files' : section
  useGlassTheme(prefs.theme)
  const tabs = [
    { id: 'devices', icon: Server, name: t('设备', 'Devices') },
    { id: 'favorites', icon: Star, name: t('我的收藏', 'Favorites') },
    { id: 'clipboard', icon: ClipboardList, name: t('快速剪贴板', 'Quick clipboard') },
    { id: 'transfers', icon: ArrowUpDown, name: t('传输记录', 'Transfers') },
    { id: 'settings', icon: Settings, name: t('设置', 'Settings') },
  ]
  const trashLink = { id: 'trash', icon: ArchiveRestore, name: t('回收站', 'Trash') }
  const links = [
    { id: 'devices', icon: House, name: t('首页', 'Home') },
    { id: 'recent', icon: Clock3, name: t('最近使用', 'Recents') },
    ...tabs.slice(1, -1),
    ...(hasTrash ? [trashLink] : []),
  ]
  const q = query.trim()
  const matches = (v: string) => v.toLowerCase().includes(q.toLowerCase())
  const toast = useCallback((s: string) => {
    clearTimeout(to.current)
    notify(s)
    to.current = window.setTimeout(() => notify(''), 3400)
  }, [])
  const closeMenu = useCallback(() => menu(undefined), [])
  function refreshHere() {
    reload((g) => g + 1)
    refresh()
  }
  function clear() {
    select(null)
    pickReceiver(undefined)
    showMonitor(false)
    marker.locate('')
    askClear(false)
    itemTools.close()
    menu(undefined)
    search('')
    fail('')
    setPage(undefined)
    setCreate(undefined)
    cancelShare()
    scroll.current?.scrollTo(0, 0)
  }
  function go(nextRoute: string, back = false, resume = false) {
    if (nextRoute === 'devices' && network.returnHome) {
      location.assign(network.returnHome + '#/devices')
      return
    }
    if (nextRoute === route) {
      search('')
      scroll.current?.scrollTo(0, 0)
      refreshHere()
      return
    }
    const target = nextRoute.split('?')[0]
    const remembered = memory.leave(
      target,
      !nextRoute.includes('?') && (back || resume || target === forward),
    )
    next(back ? route : undefined)
    clear()
    search(remembered)
    if (target === route) reload((g) => g + 1)
    location.hash = '/' + nextRoute
    setRoute(target)
  }
  function up() {
    go(
      memory.parent(
        share && parts.length
          ? folderUrl(share.id, parts.slice(0, -1))
          : share || recent || saved || config || clipboard || transfers
            ? 'files'
            : 'devices',
      ),
      true,
    )
  }
  function log(
    name: string,
    upload: boolean,
    root: string,
    parts: string[],
    size?: number,
    changed?: number,
    token?: string,
    identity?: string,
    folder = false,
    subfolder?: string,
  ) {
    const entry: Transfer = {
      name,
      at: Date.now(),
      upload,
      folder,
      identity,
      token,
      subfolder,
      size,
      changed,
      root,
      parts,
      server: network.displayName,
      target: peer?.id || 'host',
      rootName: status.shares.find((s) => s.id === root)?.name || '',
    }
    record((prev) => [entry, ...prev].slice(0, 100))
  }
  function trackSent({ item, peer: receiver, root: dest, parts: folder, receipt }: SentFile) {
    const entry: Transfer = {
      name: receipt.name,
      at: Date.now(),
      upload: true,
      size: item.size,
      changed: receipt.changed,
      identity: receipt.identity,
      root: dest.id,
      rootName: dest.name,
      parts: [...folder, receipt.name],
      target: desk?.status.device.ip === receiver.address ? 'host' : receiver.id,
      sent: {
        via: peer?.id || 'local',
        receiver: receiver.id,
        root: item.root,
        parts: item.parts,
        changed: item.changed,
      },
      server: receiver.alias || receiver.name,
    }
    record((prev) => [entry, ...prev].slice(0, 100))
  }
  function transferPreview(entry: Transfer) {
    const target = entry.target === 'host' ? 'local' : entry.target
    const path = entry.parts.join('/')
    const endpoint = desk ? '/api/library/' + encodeURIComponent(target) + '/' : '/api/'
    const source =
      entry.sent && (!desk || !network.devices.some((d) => d.id === entry.target)) ? entry.sent : undefined
    const original = source
      ? transferBase(source.via, !!desk) +
        'file?' +
        params(source.root, source.parts.join('/'), { recorded: String(source.changed) })
      : endpoint +
        'file?' +
        params(entry.root, path, entry.changed ? { recorded: String(entry.changed) } : {})
    return {
      id: entry.root + '/' + path,
      name: entry.name,
      folder: false,
      changed: entry.changed || entry.at,
      parent: entry.root,
      size: entry.size,
      remote:
        checks.status(entry) !== 'present'
          ? undefined
          : entry.token && desk
            ? '/api/library/local/saved-thumbnail?token=' + encodeURIComponent(entry.token)
            : original,
    }
  }
  async function locateTransfer(entry: Transfer) {
    if (entry.token && desk) {
      try {
        await request('/api/manage/reveal', { token: entry.token })
        toast(t('已在文件管理器中显示', 'Revealed in file manager'))
        return
      } catch (e) {
        checks.refresh()
        toast(message(e))
        return
      }
    }
    if (!entry.upload) {
      showBrowserSave(entry)
      return
    }
    locateSource(entry)
  }
  async function locateSource(entry: Transfer) {
    const rootItem = entry.parts.length === 0
    const folder = rootItem ? 'files' : folderUrl(entry.root, entry.parts.slice(0, -1))
    const targetRoute = folder + '?locate=' + encodeURIComponent(rootItem ? entry.root : entry.parts.at(-1)!)
    if (entry.target !== (peer?.id || 'host')) {
      const d = network.devices.find((p) => p.id === entry.target)
      if (entry.sent && (!desk || !d)) {
        // Only navigate to a fresh, server-confirmed Tailscale peer.
        // Session storage is not an authority for hosts or ports.
        try {
          const roster = await request<Roster>(transferBase(entry.sent.via, !!desk) + 'devices?discover=1')
          const found = [...(roster.saved || []), ...(roster.found || [])].find(
            (p) => p.id === entry.sent?.receiver && p.online,
          )
          const url = found && address(found)
          if (url) {
            const home = !desk && (network.returnHome || address(network.devices[0]))
            location.assign(
              url + '#/' + targetRoute + (home ? '&home=' + encodeURIComponent(new URL(home).host) : ''),
            )
            return
          }
        } catch (e) {
          return toast(message(e))
        }
        return toast(t('设备已移除或离线', 'Device removed or offline'))
      }
      if (!d) return toast(t('设备已移除', 'Device removed'))
      if (!d.online && d.id !== 'host') return network.actions.open(d)
      selectPeer(d.id === 'host' ? undefined : d, targetRoute)
      return
    }
    if (!status.shares.some((s) => s.id === entry.root && s.available !== false))
      return toast(t('原共享目录已移除或不可用', 'The shared folder is no longer available'))
    go(targetRoute)
  }
  const network = useNetwork({
    status,
    desk,
    peer,
    selectPeer,
    checkPeer: (d) => go('device/' + encodeURIComponent(d.id)),
    choose: () => {
      const folder = !share && !root && folders.get(deviceKey)
      go(folder || 'files', false, !!folder)
    },
    onAdded: () => {
      search('')
      if (devices) scroll.current?.scrollTo(0, 0)
    },
    refresh,
    menu,
    toast,
  })
  const visitingPeer = visiting ? network.devices.find((d) => d.id === id && d.id !== 'host') : undefined
  const title = trash
    ? trashLink.name
    : visiting
      ? visitingPeer?.name || t('设备', 'Device')
      : devices
        ? t('我的设备', 'Devices')
        : saved
          ? t('我的收藏', 'Favorites')
          : recent
            ? t('最近使用', 'Recents')
            : transfers
              ? t('传输记录', 'Transfers')
              : clipboard
                ? t('快速剪贴板', 'Quick clipboard')
                : config
                  ? t('设置', 'Settings')
                  : share
                    ? parts.at(-1) || share.name
                    : network.displayName
  const url = owner ? owner.state.url || '' : peer ? address(peer) : location.origin + '/'
  const canCut = (items: LiveItem[]) => canRelocate(status.shares, items)
  const moveTarget = share ? { root: share.id, parts, name: parts.at(-1) || share.name } : undefined
  const filesClipboard = useFileCopy<LiveItem>(
    t,
    toast,
    share?.upload && share.available !== false
      ? async (items, signal) => {
          let pasted = 0
          try {
            for (const source of items) {
              await request(
                base +
                  'copy?' +
                  params(share.id, path, source.revision ? { revision: source.revision } : undefined),
                {
                  source: source.root,
                  path: source.parts.join('/'),
                  changed: source.changed,
                  size: source.size,
                },
                signal,
              )
              pasted++
            }
            return t('已粘贴 ' + pasted + ' 个文件', 'Pasted ' + pasted + ' files')
          } catch (e) {
            return (pasted ? pasted + ' / ' + items.length + ' · ' : '') + message(e)
          } finally {
            if (!signal.aborted && pasted) refreshHere()
          }
        }
      : undefined,
    {
      canCut,
      canPaste: (items) => !!moveTarget && canRelocate(status.shares, items, moveTarget),
      paste: async (items): Promise<void> => {
        if (moveTarget) await itemTools.move(items, moveTarget)
      },
    },
  )
  const itemTools = useItems({
    clipboardActions: filesClipboard.actionsFor,
    status,
    owner,
    base,
    url,
    menu,
    focus: popup?.focus,
    go: (target) => {
      go(target)
      if (saved || recent || q) memory.rememberOrigin(target)
    },
    download,
    transfer: pickReceiver,
    refresh: () => {
      select(null)
      refreshHere()
    },
    toast,
  })
  const lastListing = useRef('')
  const watchBaseline = useRef('')
  const blockedWatch = useEffectEvent(
    () =>
      document.hidden ||
      !!selection ||
      loading ||
      !!progress ||
      !!popup ||
      !!dragging ||
      itemTools.viewing ||
      !!document.querySelector('dialog[open]'),
  )
  useEffect(() => {
    if (!share || !status.recovery || share.available === false) return
    lastListing.current = ''
    watchBaseline.current = ''
    let pending = false
    const controller = new AbortController()
    const check = async () => {
      if (pending || blockedWatch()) return
      pending = true
      try {
        const state = await request<{ stamp: string; parent: string }>(
          base + 'watch?' + params(share.id, path),
          undefined,
          controller.signal,
        )
        if (!controller.signal.aborted && !blockedWatch()) {
          const stamp = watchBaseline.current
          if (
            (stamp && stamp !== state.stamp) ||
            (!stamp && lastListing.current && lastListing.current !== state.parent)
          )
            reload((n) => n + 1)
          watchBaseline.current = state.stamp
        }
      } catch {
        /* Keep the last listing during a short disconnect. */
      } finally {
        pending = false
      }
    }
    // Older peers and filtered listings may not supply an initial stamp.
    const initial = window.setTimeout(() => {
      if (!watchBaseline.current) void check()
    }, 1500)
    const timer = setInterval(check, 6000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      clearTimeout(initial)
      controller.abort()
      document.removeEventListener('visibilitychange', check)
    }
  }, [share?.id, share?.available, base, path, status.recovery])
  const onHashChange = useEffectEvent(() => {
    const nextRoute = routeName()
    if (nextRoute !== route) {
      const remembered = memory.leave(nextRoute, !location.hash.includes('?'))
      clear()
      search(remembered)
      next(route)
      setRoute(nextRoute)
    }
  })
  useEffect(() => {
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  useEffect(() => {
    window.addEventListener('pagehide', clearPhotos)
    return () => {
      window.removeEventListener('pagehide', clearPhotos)
      clearPhotos()
      moreRequest.current?.abort()
      queue.current = []
      wake.current?.()
      transfer.current?.abort()
      transfer.current = undefined
      window.clearTimeout(to.current)
    }
  }, [])
  useEffect(() => {
    document.title = title + ' · TailPool'
    document.documentElement.lang = prefs.lang === 'en' ? 'en' : 'zh-CN'
    document.documentElement.dataset.theme = prefs.theme
    try {
      localStorage.setItem('pf.settings', JSON.stringify(prefs))
      window.dispatchEvent(new Event('pf-language'))
    } catch {
      /* session-only */
    }
  }, [title, prefs])
  useEffect(() => {
    try {
      sessionStorage.setItem(logKey, JSON.stringify(history))
    } catch {
      /* session-only */
    }
  }, [history])
  useEffect(() => {
    closeMenu()
    const canUpload = (root: string) =>
      status.shares.some((s) => s.id === root && s.upload && s.available !== false)
    setCreate((current) => (current && canUpload(current.root) ? current : undefined))
    if (route === 'trash' && !hasTrash) {
      window.history.replaceState(null, '', location.pathname + '#/devices')
      setRoute('devices')
      return
    }
    if (route === 'files') folders.delete(deviceKey)
    if (
      section === 'files' &&
      id &&
      (!share || (share.available === false && folders.get(deviceKey) === route))
    ) {
      folders.delete(deviceKey)
      clear()
      memory.reset()
      window.history.replaceState(null, '', location.pathname + '#/files')
      setRoute('files')
      toast(t('此文件夹已解除共享', 'This folder is no longer shared'))
    }
  }, [status, route])
  useLayoutEffect(() => {
    moreRequest.current?.abort()
    const scope = JSON.stringify([base, route, q, order, share?.available, share?.edit, share?.upload])
    const refreshing = !!page && listing.current === scope
    listing.current = scope
    if (!refreshing) {
      setPage(undefined)
      watchBaseline.current = ''
    }
    fail('')
    const queryParams = new URLSearchParams(location.hash.split('?')[1])
    const locate = !q ? queryParams.get('locate') || '' : ''
    const file = !q ? queryParams.get('open') || '' : ''
    const done = () => window.history.replaceState(null, '', location.pathname + '#/' + route)
    if (!share) {
      if (root && locate) {
        done()
        if (status.shares.some((s) => s.id === locate)) marker.locate(locate + '/')
        else toast(t('原共享目录已移除', 'Shared folder removed'))
      }
      load(false)
      return
    }
    const anchor = locate || file || memory.locate(refreshing) || ''
    // Only retain a bounded first page in this tab. Explicit open/locate
    // links and searches always resolve against the device.
    const reusable = !q && !locate && !file && share.available !== false && !!status.recovery
    const hit = reusable && !refreshing ? recentPages.get(scope) : undefined
    const cached =
      hit && Date.now() - hit.at < 20000 && (!anchor || hit.page.items.some((r) => r.name === anchor))
        ? hit.page
        : undefined
    if (cached) setPage(cached)
    const abort = new AbortController()
    const fetchPage = async () => {
      try {
        const data = await request<Page>(
          base + 'list?' + params(share.id, path, { q, sort: order, locate: anchor, watch: '1' }),
          undefined,
          abort.signal,
        )
        if (!abort.signal.aborted) {
          if (refreshing && !locate && !file) memory.retain()
          folders.set(deviceKey, folderUrl(share.id, parts))
          lastListing.current = data.stamp || ''
          if (data.watch) watchBaseline.current = data.watch
          if (
            cached &&
            data.items.length === cached.items.length &&
            data.items.every((r, j) => {
              const before = cached.items[j]
              return (
                r.name === before.name &&
                r.revision === before.revision &&
                r.size === before.size &&
                r.changed === before.changed &&
                r.live === before.live &&
                r.folder === before.folder
              )
            })
          )
            data.items = cached.items
          if (reusable && !data.start) {
            recentPages.delete(scope)
            if (recentPages.size >= 12) recentPages.delete(recentPages.keys().next().value!)
            recentPages.set(scope, { at: Date.now(), page: data })
          }
          setPage(data)
          if (locate || file) {
            done()
            const match = data.items.find((row) => row.name === (locate || file))
            if (!match) toast(t('未找到原项目，已打开所在文件夹', 'Item not found. Opened its folder.'))
            else if (locate) marker.locate(liveItem(base, share, match, parts).id)
            else if (!match.folder) itemTools.open(liveItem(base, share, match, parts))
          }
        }
      } catch (e) {
        if (abort.signal.aborted) return
        recentPages.delete(scope)
        if (cached) setPage(undefined)
        if (
          folders.get(deviceKey) === route &&
          e instanceof ApiError &&
          [400, 403, 404, 410].includes(e.status)
        ) {
          folders.delete(deviceKey)
          clear()
          window.history.replaceState(null, '', location.pathname + '#/files')
          setRoute('files')
          toast(
            t(
              '上次的目录已不可用，已返回共享文件夹',
              'Previous folder unavailable. Returned to shared folders.',
            ),
          )
        } else fail(message(e))
      } finally {
        if (!abort.signal.aborted) load(false)
      }
    }
    load(true)
    const timer = q ? window.setTimeout(fetchPage, 180) : undefined
    if (!q) void fetchPage()
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [share?.id, share?.available, share?.changed, route, q, generation, order, base, recentPages])
  const showRecent = recent || (root && q.length > 0 && status.shares.length > 0)
  useEffect(() => {
    setLatest(undefined)
    failLatest('')
    if (!showRecent) return
    const abort = new AbortController()
    const timer = setTimeout(
      async () => {
        try {
          const data = await request<RecentPage>(
            base + 'recent?' + new URLSearchParams({ q }),
            undefined,
            abort.signal,
          )
          if (!abort.signal.aborted) setLatest(data)
        } catch (e) {
          if (!abort.signal.aborted) failLatest(message(e))
        }
      },
      q ? 200 : 0,
    )
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [showRecent, q, status, generation, base])
  async function moreRows(previous = false) {
    if (!page || !share || loading || (moreRequest.current && !moreRequest.current.signal.aborted)) return
    moreRequest.current?.abort()
    const controller = new AbortController()
    moreRequest.current = controller
    load(true)
    try {
      const data = await request<Page>(
        base +
          'list?' +
          params(share.id, path, {
            q,
            sort: order,
            snapshot: page.snapshot || '',
            offset: String(previous ? Math.max(0, page.start - 200) : page.offset),
          }),
        undefined,
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (previous) memory.retain(true)
      const names = new Set(page.items.map((item) => item.name))
      const fresh = data.items.filter((item) => !names.has(item.name))
      setPage((old) =>
        old === page
          ? previous
            ? {
                ...old,
                snapshot: data.snapshot,
                total: data.total,
                start: data.start,
                items: [...fresh, ...old.items],
              }
            : { ...data, start: old.start, items: [...old.items, ...fresh] }
          : old,
      )
    } catch (e) {
      if (!controller.signal.aborted) toast(message(e))
    } finally {
      if (moreRequest.current === controller) moreRequest.current = undefined
      if (!controller.signal.aborted) load(false)
    }
  }
  // Let the visible page paint first. Only request the next 200 entries
  // near the bottom, keeping a real retry button on error and in older browsers.
  const autoNext = useEffectEvent(() => {
    void moreRows()
  })
  useEffect(() => {
    const button = nextPage.current
    if (!button || !page || !share || !window.IntersectionObserver || page.offset >= page.total) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || !button.isConnected) return
        observer.disconnect()
        autoNext()
      },
      { root: scroll.current, rootMargin: '0px 0px 540px 0px' },
    )
    observer.observe(button)
    return () => observer.disconnect()
  }, [page, share?.id])
  // Selection, menus and transfer progress change independently of a listing.
  // Keep the same file objects (and URLs) until the underlying data changes.
  const { decorate, favorites } = itemTools
  const newest = useMemo(() => {
    if (!showRecent || !latest) return []
    const shares = new Map(status.shares.map((s) => [s.id, s]))
    return latest.items.flatMap((row) => {
      const s = shares.get(row.share)
      return s ? [decorate(liveItem(base, s, row, row.parent ? row.parent.split('/') : []))] : []
    })
  }, [showRecent, latest, status.shares, base, decorate])
  // Paging keeps existing entry objects. Reuse their URLs and artwork when
  // the next page arrives, but never carry data across a refresh or share.
  const toItem = useMemo(() => {
    if (!share) return
    const cache = new WeakMap<RemoteEntry, LiveItem>()
    return (row: RemoteEntry) => {
      let item = cache.get(row)
      if (!item) {
        item = liveItem(base, share, row, parts)
        cache.set(row, item)
      }
      return item
    }
  }, [base, share, parts])
  const pageItems = useMemo(
    () => (toItem ? (page?.items || []).map(toItem) : undefined),
    [toItem, page?.items],
  )
  const entries = useMemo(() => {
    if (trash) return []
    if (pageItems) return pageItems
    if (recent) return newest
    const query = q.toLowerCase()
    return (saved ? favorites : status.shares.map((s) => liveItem(base, s))).filter((i) =>
      i.name.toLowerCase().includes(query),
    )
  }, [pageItems, recent, newest, saved, favorites, status.shares, base, q, trash])
  const nodes = useMemo(
    () => (share ? entries : (sorted(entries, order) as LiveItem[])).map(decorate),
    [share, entries, order, decorate],
  )
  const visibleItems = useMemo(
    () => (recent || !newest.length ? nodes : [...nodes, ...newest]),
    [recent, nodes, newest],
  )
  const editingName = itemTools.actions.renaming
  useEffect(() => {
    if (editingName && !loading && !visibleItems.some((item) => item.id === editingName.id))
      editingName.cancel()
  }, [editingName, loading, visibleItems])
  const lib: Library = { devices: network.devices, items: visibleItems, recent: [], history: [] }
  const current = useMemo(() => {
    if (!selection) return []
    const ids = new Set(selection)
    return visibleItems.filter((i) => ids.has(i.id))
  }, [visibleItems, selection])
  const selecting = files && (narrow ? selection !== null : current.length > 0)
  const scope = files ? route + '?' + q : undefined
  useEffect(() => select(null), [scope])
  useEffect(() => {
    if (!selection || loading) return
    if (!current.length && (!narrow || selection.length)) select(null)
    else if (current.length !== selection.length) select(current.map((item) => item.id))
  }, [selection, current.length, narrow, loading])
  const browser = useDesktopFiles({
    ...filesClipboard.shortcuts,
    scroll,
    previewPane: prefs.previewPane,
    scope,
    narrow,
    heldRow: popup?.floating ? popup.source : undefined,
    closeMenu,
    canDrag: (items) => !!share && canCut(items),
    items: visibleItems,
    selected: selection,
    select,
    open: itemTools.open,
    rename: (items) => {
      if (status.recovery && itemTools.mayRemove(items) && items.every((i) => !!i.revision))
        itemTools.rename(items)
    },
    canMove: (items, target) =>
      !!share &&
      target.root === share.id &&
      target.parts.length > 0 &&
      items.every((i) => i.root === share.id) &&
      canRelocate(status.shares, items, target),
    move: (items, target) => void itemTools.move(items, target),
    remove: (items) => {
      if (itemTools.mayRemove(items)) itemTools.askRemove(items)
    },
  })
  const inspected = browser.item
  // The same sort and share-scoped route as entering the folder. Older
  // servers return a normal page, so also trim and filter on the client.
  const folderContents = useCallback(
    async (id: string, signal: AbortSignal) => {
      const [root, ...parts] = id.split('/')
      const path = parts.join('/')
      const query = params(root, path, { sort: order, peek: '1' })
      const hit = peeks.get(query)
      let items: RemoteEntry[]
      if (hit && Date.now() - hit.at < 15000) items = hit.items
      else {
        items = (await request<Pick<Page, 'items'>>(base + 'list?' + query, undefined, signal)).items
          .filter((e) => !e.folder)
          .slice(0, 3)
        if (peeks.size >= 80) peeks.delete(peeks.keys().next().value!)
        peeks.set(query, { at: Date.now(), items })
      }
      return items.map((entry) => {
        const local = path ? path + '/' + entry.name : entry.name
        return {
          ...entry,
          id: root + '/' + local,
          parent: id,
          remote: base + 'file?' + params(root, local, { v: String(entry.changed) }),
        }
      })
    },
    [base, order, peeks],
  )
  const fileProps = {
    lib,
    folderContents,
    actions: {
      ...itemTools.actions,
      select: (item: FileItem) =>
        select((old) =>
          old?.includes(item.id) ? old.filter((id) => id !== item.id) : [...(old || []), item.id],
        ),
      ...browser.actions,
      located: marker.located,
      isCut: filesClipboard.isCut,
    },
    narrow,
    selected: selection || [],
    selecting,
  }
  const allFavorites = current.every((i) => i.favorite)
  const filesOnly = current.length > 0 && current.every((i) => !i.folder)
  const selectedTools =
    selecting &&
    !progress &&
    (narrow ? (
      <MobileSelection
        items={current}
        done={() => select(null)}
        favorite={itemTools.favoriteMany}
        download={downloadSelection}
        copy={filesClipboard.shortcuts.copy}
        cut={canCut(current) ? filesClipboard.cut : undefined}
        allowTransfer={
          !status.restricted &&
          current.every((i) => !i.folder || !!(status.recovery && i.parts.length && i.revision))
        }
        transfer={pickReceiver}
        remove={itemTools.mayRemove(current) ? itemTools.askRemove : undefined}
      />
    ) : (
      <div className="selection">
        <GlassTools label={t('选择', 'Selection')}>
          <IconButton
            icon={CheckCheck}
            size={18}
            label={t('全选', 'Select all')}
            aria-pressed={current.length === visibleItems.length}
            onClick={() =>
              select(current.length === visibleItems.length ? null : visibleItems.map((i) => i.id))
            }
          />
          <span className="selected-count">
            {t('已选 ' + current.length + ' 项', current.length + ' selected')}
          </span>
          <IconButton icon={X} size={18} label={t('完成', 'Done')} onClick={() => select(null)} />
        </GlassTools>
        <GlassTools label={t('所选项目', 'Selected items')}>
          <IconButton
            icon={allFavorites ? StarOff : Star}
            size={18}
            label={allFavorites ? t('取消收藏', 'Remove favorite') : t('收藏', 'Favorite')}
            onClick={() => {
              if (itemTools.favoriteMany(current)) select(null)
            }}
          />
          <IconButton
            icon={ArrowDownToLine}
            size={18}
            label={t('下载', 'Download')}
            onClick={() => void downloadSelection(current)}
          />
          {filesOnly && (
            <IconButton
              icon={Copy}
              label={t('复制', 'Copy')}
              onClick={() => {
                filesClipboard.shortcuts.copy(current)
                select(null)
              }}
            />
          )}
          {share?.edit && status.recovery && current.every((i) => !!i.revision) && (
            <IconButton
              icon={TextCursorInput}
              label={t('重命名', 'Rename')}
              onClick={() => itemTools.rename(current)}
            />
          )}
          {canCut(current) && (
            <IconButton
              icon={Scissors}
              label={t('剪切', 'Cut')}
              onClick={() => {
                if (filesClipboard.cut(current)) select(null)
              }}
            />
          )}
          {!status.restricted &&
            current.length > 0 &&
            current.every((i) => !i.folder || (status.recovery && i.parts.length && i.revision)) && (
              <IconButton
                icon={Send}
                size={18}
                label={t('传输', 'Transfer')}
                onClick={() => pickReceiver(current)}
              />
            )}
          <IconButton
            icon={Trash2}
            size={18}
            className="red"
            label={t('删除', 'Delete')}
            disabled={!itemTools.mayRemove(current)}
            onClick={() => itemTools.askRemove(current)}
          />
        </GlassTools>
      </div>
    ))
  const writable = status.shares.filter((s) => s.upload && s.available !== false)

  async function saveItems(items: LiveItem[]) {
    if (transfer.current) {
      toast(t('正在传输，请稍后再试', 'A transfer is in progress'))
      return
    }
    const ctrl = (transfer.current = new AbortController())
    let done = 0
    try {
      for (const i of items) {
        const filename = i.name + (i.folder ? '.zip' : '')
        advance({
          name: filename,
          download: true,
          position: items.length > 1 ? done + 1 + ' / ' + items.length : undefined,
        })
        const result = await request<{ token: string; name: string; subfolder?: string }>(
          base + 'save?' + params(i.root, i.parts.join('/'), { folder: i.folder ? '1' : '0' }),
          {},
          ctrl.signal,
        )
        log(
          result.name,
          false,
          i.root,
          i.parts,
          i.size,
          i.changed,
          result.token,
          undefined,
          i.folder,
          result.subfolder,
        )
        done++
      }
      toast(t('已保存到下载目录', 'Saved to download folder'))
    } catch (e) {
      toast(
        (items.length > 1 ? done + ' / ' + items.length + ' · ' : '') +
          (ctrl.signal.aborted ? t('下载已取消', 'Download cancelled') : message(e)),
      )
    } finally {
      transfer.current = undefined
      advance(undefined)
    }
  }
  async function downloadSelection(items: LiveItem[]) {
    if (!items.length) return
    const included = new Set(items.map((i) => i.id))
    const outer = items.filter(
      (i) => !i.parts.some((_, n) => included.has(i.root + '/' + i.parts.slice(0, n).join('/'))),
    )
    if (outer.length === 1 || desk?.state.downloadPath) {
      select(null)
      if (outer.length === 1) await download(outer[0])
      else await saveItems(outer)
      return
    }
    const prefix =
      outer[0].parts.length && outer.every((i) => i.parent === outer[0].parent && i.parts.length)
        ? outer[0].id.slice(0, outer[0].id.lastIndexOf('/') + 1)
        : ''
    const params = new URLSearchParams({ prefix })
    for (const i of outer) params.append('entry', (i.folder ? 'd' : 'f') + i.id.slice(prefix.length))
    const query = params.toString()
    if (outer.length > 1000 || query.length > 19 * 1024) {
      toast(t('选区过大，请分批下载或先设置下载路径', 'Split the selection or set a download folder first'))
      return
    }
    const url = base + 'bundle?' + query
    // Check support before starting a navigation to an older peer.
    try {
      const response = await fetch(url, { method: 'HEAD', cache: 'no-store', redirect: 'error' })
      if (!response.ok || !response.headers.get('Content-Disposition')?.startsWith('attachment')) {
        toast(
          t(
            '无法打包，请刷新或更新共享电脑上的 TailPool',
            'Cannot bundle files. Refresh or update TailPool on the other device.',
          ),
        )
        return
      }
      const a = document.createElement('a')
      a.href = url
      a.download = 'TailPool.zip'
      document.body.appendChild(a)
      a.click()
      a.remove()
      for (const i of outer.slice(0, 100))
        log(i.name, false, i.root, i.parts, i.size, i.changed, undefined, undefined, i.folder)
      select(null)
      toast(t('已请求打包下载', 'ZIP download requested'))
    } catch (e) {
      toast(message(e))
    }
  }
  async function download(i: LiveItem) {
    const filename = i.name + (i.folder ? '.zip' : '')
    if (desk?.state.downloadPath) return saveItems([i])
    const link = document.createElement('a')
    link.href = i.folder ? base + 'archive?' + params(i.root, i.parts.join('/')) : i.remote + '&download=1'
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    log(filename, false, i.root, i.parts, i.size, i.changed, undefined, undefined, i.folder)
  }
  useEffect(() => {
    if (!progress) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [!!progress])
  function upload(files: File[], dest = target.current, dirs?: string[]) {
    if (!dest || (!files.length && !dirs?.length)) return
    if (progress?.download) return toast(t('请等待下载完成', 'Wait for the download'))
    const batch = { files, dest, dirs }
    if (transfer.current) {
      queue.current.push(batch)
      updateQueue([...queue.current])
      return
    }
    void runUpload(batch)
  }
  async function runUpload(batch: Batch) {
    const { files: list, dest } = batch

    let gate: Promise<void> | undefined
    const wait = async () => {
      if (wake.current) await gate
      ctrl.signal.throwIfAborted()
    }
    pauseUpload.current = () => {
      gate = new Promise<void>((resolve) => (wake.current = resolve))
      markPaused(true)
    }
    advance({ name: list[0]?.name || batch.dirs?.[0] || '' })
    const ctrl = new AbortController()
    transfer.current = ctrl
    try {
      const report = await uploadTree(
        batch,
        [
          base,
          { ...dest, partUpload: status.partUpload },
          list,
          !!status.liveUpload,
          ctrl.signal,
          advance,
          (file, result) => {
            log(
              file.name,
              true,
              dest.id,
              [...(dest.path ? dest.path.split('/') : []), ...file.name.split('/')],
              file.size,
              result.changed,
              undefined,
              result.identity,
            )
          },
          wait,
        ],
        wait,
      )
      if (transfer.current !== ctrl || !report.total) return
      if (
        report.remainingFiles?.length &&
        !batch.dirs &&
        !list.some((f) => f.webkitRelativePath) &&
        !report.cancelled
      )
        retry({ ...batch, files: report.remainingFiles })
      if (
        !report.cancelled &&
        !report.failures.length &&
        document.hidden &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          if (localStorage.getItem('tailpool.notify') === 'on')
            new Notification('TailPool', { body: t('上传已完成', 'Upload complete') })
        } catch {
          /*Mobile browsers may require a service worker.*/
        }
      }
      if (report.total > 1 && (report.failures.length || report.cancelled)) reportUpload(report)
      else if (report.cancelled) toast(t('上传已取消', 'Upload cancelled'))
      else if (report.failures.length) toast(report.failures[0].reason)
      else
        toast(
          t(
            '已上传 ' + report.completed + ' 个文件',
            report.completed === 1 ? '1 file uploaded' : report.completed + ' files uploaded',
          ),
        )
    } catch (e) {
      if (transfer.current === ctrl)
        toast(ctrl.signal.aborted ? t('上传已取消', 'Upload cancelled') : message(e))
    } finally {
      if (transfer.current === ctrl) {
        transfer.current = undefined
        resume()
        const next = queue.current.shift()
        updateQueue([...queue.current])
        if (next) void runUpload(next)
        else {
          advance(undefined)
          manage(false)
        }
        refreshHere()
      }
    }
  }
  function pickFiles(d: DriveShare, p: string, files: File[] = []) {
    target.current = { id: d.id, path: p }
    if (files.length) void upload(files)
    else {
      input.current?.removeAttribute('webkitdirectory')
      input.current?.click()
    }
  }
  function send(files: File[] = []) {
    if (share?.upload && share.available !== false) {
      pickFiles(share, path, files)
      return
    }
    toast(t('此文件夹为只读', 'This folder is read-only'))
  }
  function beginCreate(kind: NewItem) {
    const dest = share
    if (!dest?.upload || dest.available === false) return
    type('')
    formFail('')
    setCreate({ kind, root: dest.id })
  }
  async function makeItem() {
    if (!create || making) return
    const dest = writable.find((s) => s.id === create.root)
    const folder = create.kind === 'folder'
    const raw = name.trim()
    const value = !folder && !raw.includes('.') ? raw + '.txt' : raw
    if (!dest || !raw || !validName(value)) {
      formFail(folder ? t('文件夹名称无效', 'Invalid folder name') : t('文件名称无效', 'Invalid file name'))
      return
    }
    make(true)
    try {
      // Reuse exclusive-create semantics. A zero-length upload creates a
      // regular file, never truncates an existing name, and isn't a transfer.
      const result = await request<{ changed: number }>(
        base + (folder ? 'folder?' : 'upload?') + params(dest.id, path, { name: value }),
        folder ? {} : new Blob([]),
      )
      setCreate(undefined)
      search('')
      refreshHere()
      const item = liveItem(base, dest, { name: value, folder, changed: result.changed, size: 0 }, parts)
      if (dest.edit && isText(item)) itemTools.edit(item)
      else toast(folder ? t('已新建文件夹', 'Folder created') : t('已新建文件', 'File created'))
    } catch (e) {
      formFail(message(e))
    } finally {
      make(false)
    }
  }
  const sorting: MenuAction[] = (
    [
      ['default', SlidersHorizontal, t('默认顺序', 'Default')],
      ['name', ArrowDownAZ, t('名称', 'Name')],
      ['date', CalendarDays, t('修改时间', 'Date modified')],
      ['size', HardDrive, t('大小', 'Size')],
    ] as const
  ).map(([key, icon, label]) => ({
    label,
    icon,
    active: key === order,
    run: () => {
      rememberView({ sort: key as Sort })
      settings({ ...prefs, sort: key as Sort })
    },
  }))
  const createActions: MenuAction[] = []
  if (root && !status.restricted)
    createActions.push({
      label: t('新建共享文件夹', 'New shared folder'),
      icon: FolderPlus,
      run: addShare,
    })
  if (share?.upload && share.available !== false)
    createActions.push(
      {
        label: t('上传文件', 'Upload files'),
        icon: ArrowUpFromLine,
        run: () => send(),
        disabled: !!progress?.download,
      },
      ...('webkitdirectory' in document.createElement('input')
        ? [
            {
              label: t('上传整个文件夹', 'Upload folder'),
              icon: FolderUp,
              disabled: !!progress?.download,
              run: () => {
                target.current = { id: share.id, path }
                input.current?.setAttribute('webkitdirectory', '')
                input.current?.click()
              },
            },
          ]
        : []),
      { label: t('新建文件', 'New file'), icon: FilePlus2, run: () => beginCreate('file') },
      { label: t('新建文件夹', 'New folder'), icon: FolderPlus, run: () => beginCreate('folder') },
    )
  if (files) createActions.push(...filesClipboard.actions)
  function options() {
    const items: MenuAction[] = narrow && (root || share) ? [...createActions] : []
    if (narrow && files) {
      if (items.length) items[0] = { ...items[0], group: true }
      items.unshift({
        icon: ListChecks,
        label: t('选择', 'Select'),
        disabled: !visibleItems.length || !!progress,
        run: () => select([]),
      })
    }
    if (owner && (root || (!narrow && share)))
      items.push({ icon: Share2, label: t('共享设置', 'Sharing'), run: owner.configure })
    if (root && narrow)
      items.push({ label: t('资源监控', 'Resource monitor'), icon: Activity, run: () => showMonitor(true) })
    if (root && narrow) items.push({ label: t('最近使用', 'Recents'), icon: Clock3, run: () => go('recent') })
    if (files && itemTools.undoAction) items.push(itemTools.undoAction)
    return items
  }
  const searchBar =
    files || devices ? (
      <SearchBar
        create={!narrow ? createActions : undefined}
        key={route}
        placeholder={t('搜索', 'Search')}
        value={query}
        onChange={(value) => {
          search(value)
          scroll.current?.scrollTo(0, 0)
        }}
      />
    ) : null
  function changeView(layout: Layout) {
    if (layout === view) return
    memory.reflow()
    rememberView({ view: layout })
    settings({ ...prefs, view: layout })
  }
  const controls = (
    <FileTools
      previewPane={prefs.previewPane}
      onPreviewPane={() => settings({ ...prefs, previewPane: !prefs.previewPane })}
      t={t}
      narrow={narrow}
      view={view}
      change={changeView}
      actions={options()}
      refresh={refreshHere}
      sort={sorting}
      onSort={(e) => menu({ ...anchor(e), items: sorting })}
    />
  )
  const deviceList = (side = false) => (
    <DeviceList
      icon={(d) => <DeviceIcon device={d} />}
      side={side}
      list={!side && prefs.homeList}
      devices={network.orderedDevices.filter(
        (d) => side || matches(d.name) || matches(d.original || '') || matches(d.address),
      )}
      active={visiting ? id : active === 'files' ? network.current.id : undefined}
      actions={network.actions}
    />
  )
  function refreshDevices() {
    refreshHere()
    return network.reload(true)
  }
  const transferTools = (
    <TransferTools
      t={t}
      refresh={history.length ? checks.refresh : refreshHere}
      clear={history.length ? () => askClear(true) : undefined}
    />
  )
  const addDevice = (
    <IconButton
      icon={Plus}
      size={25}
      label={t('添加设备', 'Add device')}
      glassSize="md"
      onClick={network.add}
    />
  )
  const emptyPeer = !owner && root && !status.shares.length && !q
  const first = !!owner && root && !status.shares.length && !q
  const failure = error || (showRecent ? latestError : '')
  return (
    <div className={'app live-drive ' + (narrow ? 'narrow' : 'wide') + (collapsed ? ' collapsed' : '')}>
      {!narrow && (
        <aside className="side">
          <button
            className="brand"
            aria-label="TailPool"
            title={collapsed ? t('我的设备', 'My devices') : undefined}
            onClick={() => go('devices')}
          >
            <img src="/brand.png" alt="" />
            {!collapsed && 'TailPool'}
          </button>
          <nav className="side-nav" aria-label={t('资源库', 'Library')}>
            {links.map((x) => (
              <button
                key={x.id}
                aria-label={x.name}
                title={collapsed ? x.name : undefined}
                className={x.id === active ? 'active' : ''}
                onClick={() => (x.id === 'trash' ? itemTools.recover({ root: '', path: '' }) : go(x.id))}
              >
                <x.icon size={20} strokeWidth={1.85} />
                {!collapsed && x.name}
              </button>
            ))}
          </nav>
          <div className="devices-heading">
            <button onClick={() => go('devices')}>{t('我的设备', 'My devices')}</button>
            <div className="side-controls">
              <IconButton
                icon={RefreshCw}
                label={t('刷新设备', 'Refresh devices')}
                size={15}
                className={network.loading ? 'spin' : ''}
                onClick={refreshDevices}
              />
              <IconButton icon={Plus} label={t('添加设备', 'Add device')} size={20} onClick={network.add} />
            </div>
          </div>
          <div className="side-scroll">{deviceList(true)}</div>
          <div className="side-footer">
            <button
              aria-label={t('设置', 'Settings')}
              title={collapsed ? t('设置', 'Settings') : undefined}
              className={'settings-btn ' + (config ? 'active' : '')}
              onClick={() => go('settings')}
            >
              <Settings size={21} />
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
      )}
      <main
        className={'workspace ' + (dragging ? 'drop-zone' : '')}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            if (share?.upload && share.available !== false) drag(true)
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          drag(false)
          if (!share || !e.dataTransfer.files.length) return
          const files = Array.from(e.dataTransfer.files)
          const over = (e.target as Element).closest<HTMLElement>('.file-row[data-row]')?.dataset.row
          const dir = visibleItems.find((i) => i.id === over && i.folder)
          const entries = Array.from(e.dataTransfer.items)
            .map((i) => i.webkitGetAsEntry?.())
            .filter((v): v is FileSystemEntry => !!v)
          if (entries.some((i) => i.isDirectory)) {
            if (!share.upload || entries.length !== files.length)
              return toast(t('无法读取完整目录', 'Unable to read directory'))
            const dest = { id: share.id, path: dir ? dir.parts.join('/') : path }
            void dropped(entries)
              .then((b) => upload(b.files, dest, b.dirs))
              .catch((e) => toast(message(e)))
            return
          }
          if (!dir) return send(files)
          const dest = status.shares.find((s) => s.id === dir.root)
          if (!dest?.upload || dest.available === false)
            return toast(t('无法写入这个文件夹', 'Cannot write to this folder'))
          pickFiles(dest, dir.parts.join('/'), files)
        }}
      >
        {narrow ? (
          <header className={'mobile-head ' + (devices ? 'home-head' : config ? 'settings-head' : '')}>
            {selecting && (
              <SelectionTitle
                count={current.length}
                items={visibleItems}
                select={select}
                partial={!!share && !!page && (page.start > 0 || page.offset < page.total)}
              />
            )}
            {!devices && !selecting && (
              <div className="mobile-title">
                <div className="mobile-leading">
                  {visiting || share || root || recent ? (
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
                {files && controls}
                {transfers && transferTools}
              </div>
            )}
            {devices && (
              <div className="mobile-search">
                {searchBar}
                <HomeTools
                  refresh={refreshDevices}
                  list={prefs.homeList}
                  toggle={() => settings({ ...prefs, homeList: !prefs.homeList })}
                >
                  {addDevice}
                </HomeTools>
              </div>
            )}
          </header>
        ) : (
          <header className="desktop-head">
            <GlassTools label={t('浏览历史', 'Browse history')}>
              <IconButton
                icon={ChevronLeft}
                label={t('返回', 'Back')}
                size={21}
                disabled={devices}
                onClick={up}
              />
              <IconButton
                icon={ChevronRight}
                label={t('前进', 'Forward')}
                size={21}
                disabled={!forward}
                onClick={() => forward && go(forward)}
              />
            </GlassTools>
            <div className="crumbs">
              {share && (
                <span>
                  <button className="truncate" onClick={() => go('files')}>
                    {network.displayName}
                  </button>
                </span>
              )}
              {share && parts.length > 0 && (
                <span>
                  <ChevronRight size={15} />
                  <button className="truncate" onClick={() => go(folderUrl(share.id))}>
                    {share.name}
                  </button>
                </span>
              )}
              {share &&
                parts.slice(0, -1).map((p, i) => (
                  <span key={i}>
                    <ChevronRight size={15} />
                    <button
                      className="truncate"
                      onClick={() => go(folderUrl(share.id, parts.slice(0, i + 1)))}
                    >
                      {p}
                    </button>
                  </span>
                ))}
              <span className="last">
                {share && <ChevronRight size={15} />}
                <h1 className="truncate">{title}</h1>
                {root && (
                  <IconButton
                    label={t('设备选项', 'Device options')}
                    size={17}
                    icon={ChevronDown}
                    onClick={(e) => network.options(e, network.current)}
                  />
                )}
              </span>
            </div>
            <div className="head-commands">
              {searchBar}
              {devices && (
                <>
                  <RefreshButton label={t('刷新', 'Refresh')} refresh={refreshDevices} />
                  {addDevice}
                </>
              )}
              {files && controls}
              {transfers && transferTools}
            </div>
          </header>
        )}

        {lost && (
          <button role="alert" className="live-lost" onClick={refresh}>
            <RefreshCw size={15} />
            {t('连接暂时中断，点按重试', 'Connection lost. Tap to retry.')}
          </button>
        )}
        <div
          className={
            'browser-area' + (browser.paneVisible ? ' has-preview' : '') + (selecting ? ' has-selection' : '')
          }
        >
          <div className="browse-column">
            <div className="browse-scroll" ref={scroll} onContextMenu={filesClipboard.context(menu)}>
              <div
                className={trash ? 'content trash-content' : root ? 'content share-home' : 'content'}
                key={route}
              >
                {trash && (
                  <Recovery
                    inline
                    device={status.device.alias || status.device.name}
                    shares={owner?.state.shares || status.shares}
                    key={access}
                    base={base}
                    location={{ root: '', path: '' }}
                    refresh={refreshHere}
                  />
                )}
                {visiting && (
                  <DeviceVisit
                    key={route}
                    peer={visitingPeer}
                    desktop={!!desk}
                    ready={network.ready}
                    checking={network.loading}
                    reload={network.reload}
                    open={network.enterPeer}
                    attempt={generation}
                  />
                )}
                {emptyPeer && (
                  <DeviceNotice
                    device={network.current}
                    issue="empty"
                    detail={
                      status.firstShareReady
                        ? t(
                            '选择磁盘，添加已有文件夹或新建共享文件夹。',
                            'Choose a drive, then select a folder or create one.',
                          )
                        : undefined
                    }
                    retry={status.firstShareReady ? undefined : refreshHere}
                    addFolder={status.firstShareReady ? addShare : undefined}
                  />
                )}
                {files && !emptyPeer && (
                  <>
                    {!narrow && root && (
                      <div className="section-heading">
                        <h2>{t('共享文件夹', 'Shared folders')}</h2>
                        {owner && status.shares.length > 0 && !owner.state.active && (
                          <button className="text-btn start-sharing" onClick={owner.configure}>
                            <Share2 size={16} />
                            {owner.state.pending ? t('等待连接', 'Pending') : t('开始共享', 'Start sharing')}
                          </button>
                        )}
                      </div>
                    )}
                    {share && page && page.start > 0 && (
                      <button className="load-btn" disabled={loading} onClick={() => void moreRows(true)}>
                        {t('显示前面的项目', 'Show previous items')} · {page.start}
                      </button>
                    )}
                    {first ? (
                      <div className="first-folder">
                        <button className="pick-first" onClick={addShare}>
                          <FolderArt />
                          <span>
                            <Plus size={18} />
                            {t('新建共享文件夹', 'New shared folder')}
                          </span>
                        </button>
                        <button className="text-btn" onClick={owner.configure}>
                          {t('共享设置', 'Sharing')}
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    ) : failure ? (
                      <div className="live-empty">
                        <p role="alert">{failure}</p>
                        <button className="text-btn" onClick={refreshHere}>
                          <RefreshCw size={16} />
                          {t('重试', 'Retry')}
                        </button>
                      </div>
                    ) : (loading && !page) || (showRecent && !latest && !nodes.length) ? (
                      <div className="live-empty">
                        <div className="live-spinner" aria-hidden="true" />
                        <span role="status">{t('正在加载文件…', 'Loading files…')}</span>
                      </div>
                    ) : !nodes.length ? (
                      !(root && q && newest.length) && (
                        <Empty icon={q ? Search : saved ? Star : FolderOpen}>
                          {q
                            ? t('没有匹配的项目', 'No results')
                            : saved
                              ? t('暂无收藏', 'No favorites')
                              : recent
                                ? t('暂无最近文件', 'No recent files')
                                : t('此文件夹为空', 'Empty folder')}
                        </Empty>
                      )
                    ) : (
                      <Files
                        {...fileProps}
                        items={nodes}
                        layout={view}
                        type={root ? 'shares' : recent ? 'recent' : saved ? 'location' : 'normal'}
                      />
                    )}
                    {share && page && page.offset < page.total && (
                      <button
                        className="load-btn"
                        ref={nextPage}
                        onClick={() => void moreRows()}
                        disabled={loading}
                      >
                        {loading ? t('加载中…', 'Loading…') : t('显示更多', 'Show more')} · {page.offset} /{' '}
                        {page.total}
                      </button>
                    )}
                    {recent && latest?.limited && (
                      <p className="footnote">
                        {t(
                          '仅显示最近扫描到的文件。进入文件夹可查看全部。',
                          'Showing a limited scan. Open a folder to browse all files.',
                        )}
                      </p>
                    )}

                    {root && q && newest.length > 0 && (
                      <section className="matching-files">
                        <div className="section-heading">
                          <h2>{t('匹配文件', 'Matching files')}</h2>
                        </div>
                        <Files {...fileProps} items={newest} layout="list" type="recent" />
                      </section>
                    )}
                  </>
                )}
                {devices && deviceList()}
                {transfers && progress && !progress.download && (
                  <button className="tp-row" onClick={() => manage(true)}>
                    {t('上传队列', 'Upload queue')} · {progress.name} ({1 + waiting.length})
                  </button>
                )}
                {transfers && retryBatch && (
                  <button
                    className="tp-row"
                    onClick={() => {
                      retry(undefined)
                      upload(retryBatch.files, retryBatch.dest)
                    }}
                  >
                    {t('重试上传', 'Retry upload')} · {retryBatch.files[0]?.name}
                  </button>
                )}
                {transfers &&
                  (history.length ? (
                    <div className="transfers">
                      {history.map((r, i) => (
                        <TransferLine
                          key={r.at + '-' + i}
                          item={transferPreview(r)}
                          state={checks.status(r)}
                          source={!r.upload && !r.token}
                          icon={r.upload ? ArrowUpFromLine : ArrowDownToLine}
                          label={
                            r.sent
                              ? t('已传输', 'Sent')
                              : r.upload
                                ? t('已上传', 'Uploaded')
                                : r.token
                                  ? t('已下载', 'Downloaded')
                                  : t('已请求下载', 'Download requested')
                          }
                          at={r.at}
                          place={
                            r.token
                              ? desk?.state.downloadPath && checks.status(r) === 'present'
                                ? [desk.state.downloadPath, r.subfolder]
                                    .filter(Boolean)
                                    .join(desk.state.platform === 'windows' ? '\\' : '/')
                                : t('本机下载', 'Local downloads')
                              : !r.upload
                                ? t('浏览器下载项', 'Browser downloads')
                                : [
                                    network.devices.find((d) => d.id === r.target)?.name || r.server,
                                    r.rootName,
                                    ...r.parts.slice(0, -1),
                                  ]
                                    .filter(Boolean)
                                    .join(' / ')
                          }
                          open={() => void locateTransfer(r)}
                        />
                      ))}
                    </div>
                  ) : (
                    <Empty icon={ArrowUpDown}>{t('暂无传输记录', 'No transfers yet')}</Empty>
                  ))}
                {clipboard && (
                  <Clipboard
                    entry={clipDraft}
                    setEntry={setClipDraft}
                    base={base}
                    shareBase={url}
                    host={network.displayName}
                    enable={owner && !owner.state.active ? owner.configure : undefined}
                    toast={toast}
                  />
                )}
                {config && (
                  <Appearance
                    prefs={prefs}
                    update={updateAppearance}
                    desk={desk}
                    refresh={desk?.reload || refresh}
                  />
                )}
              </div>
            </div>
            {root && !emptyPeer && !q && !narrow && !selecting && <ServerResources base={base} />}
          </div>
          {browser.paneVisible && (
            <InspectorPane
              item={inspected}
              selectedCount={current.length}
              open={itemTools.open}
              download={download}
              share={inspected && itemTools.fileLink(inspected) ? itemTools.share : undefined}
            />
          )}
        </div>
        {selectedTools}
        {narrow && !selecting && (
          <MobileNavigation
            tabs={hasTrash ? [...tabs.slice(0, -1), trashLink, tabs[tabs.length - 1]] : tabs}
            label={t('主导航', 'Navigation')}
            value={visiting || active === 'files' || recent ? 'devices' : active}
            go={(tab) => go(memory.mobileTarget(tab), false, tab === 'devices')}
          />
        )}
        {progress && (
          <div className="send-progress glass">
            {progress.download ? <ArrowDownToLine size={18} /> : <ArrowUpFromLine size={18} />}
            <div className="two-lines">
              <strong>
                {progress.retrying && t('正在重连 · ', 'Reconnecting · ')}
                {paused && t('暂停中 · ', 'Paused · ')}
                {waiting.length > 0 && '+' + waiting.length + ' · '}
                {progress.position && progress.position + ' · '}
                {progress.name}
              </strong>
              <progress aria-label={progress.name} max={1} value={progress.value} />
            </div>
            {!progress.download && (
              <IconButton
                icon={ListOrdered}
                label={t('上传队列', 'Upload queue')}
                onClick={() => manage(true)}
              />
            )}
            {!progress.download && (
              <IconButton
                icon={paused ? Play : Pause}
                label={paused ? t('继续上传', 'Resume upload') : t('暂停上传', 'Pause upload')}
                onClick={() => (paused ? resume() : pauseUpload.current())}
              />
            )}
            {progress.value !== undefined && <small>{Math.round(progress.value * 100)}%</small>}
            <IconButton
              label={progress.download ? t('取消下载', 'Cancel download') : t('取消上传', 'Cancel upload')}
              icon={X}
              onClick={() => {
                resume()
                transfer.current?.abort()
              }}
            />
          </div>
        )}
      </main>
      <input
        hidden
        type="file"
        multiple
        ref={input}
        aria-label={t('选择本地文件', 'Choose files')}
        onChange={(e) => {
          void upload(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      {update && config && !snack && !progress && (
        <a
          className="toast glass"
          href={'https://github.com/izcw/TailPool/releases/tag/' + update.tag}
          target="_blank"
          rel="noreferrer"
        >
          {t('发现新版本', 'New release')} · {update.tag}
        </a>
      )}
      {snack && !progress && !itemTools.viewing && (
        <div role="status" className="toast glass">
          {snack}
        </div>
      )}
      {popup && <Popup menu={popup} close={closeMenu} />}
      {tasks && progress && (
        <Modal title={t('上传队列', 'Upload queue')} close={() => manage(false)}>
          <div className="sheet-body tp-panes">
            <strong>{progress.name}</strong>
            <progress max={1} value={progress.value} />
            <small>
              {progress.rate} · {t('在当前文件或分段完成后暂停', 'Pauses after this file or chunk')}
            </small>
            <div className="tp-buttons">
              <button onClick={() => (paused ? resume() : pauseUpload.current())}>
                {paused ? t('继续上传', 'Resume upload') : t('暂停上传', 'Pause upload')}
              </button>
              <button
                onClick={() => {
                  resume()
                  transfer.current?.abort()
                }}
              >
                {t('取消当前任务', 'Cancel current')}
              </button>
            </div>
            {waiting.map((b, i) => (
              <button
                className="tp-row"
                key={i}
                onClick={() => {
                  queue.current = queue.current.filter((v) => v !== b)
                  updateQueue([...queue.current])
                }}
              >
                <span>
                  {b.files[0]?.name || b.dirs?.[0]} · {b.files.length}
                </span>
                <X size={16} />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {uploadReport && <UploadSummary report={uploadReport} close={() => reportUpload(undefined)} />}
      {browserSave && transfers && (
        <Modal title={t('浏览器下载项', 'Browser downloads')} close={() => showBrowserSave(undefined)}>
          <div className="sheet-body">
            <div className="pref-card">
              <div className="pref-line">
                <FolderOpen size={20} />
                <span className="two-lines">
                  <strong dir="auto" className="truncate">
                    {browserSave.name}
                  </strong>
                </span>
              </div>
            </div>
            <p className="footnote">
              {narrow
                ? t(
                    '在浏览器的下载项中查看保存位置。iPhone 也可打开“文件”App，在“下载项”中查找。',
                    'Check your browser’s downloads. On iPhone, look in Files → Downloads.',
                  )
                : t(
                    '请在浏览器的下载记录中选择“在文件夹中显示”。网页无法读取浏览器的保存路径。',
                    'Select “Show in folder” in your browser’s download history. Websites cannot read the save location.',
                  )}
            </p>
            <button
              className="primary-action"
              onClick={() => {
                showBrowserSave(undefined)
                locateSource(browserSave)
              }}
            >
              {t('查看源文件位置', 'Show source location')}
            </button>
          </div>
        </Modal>
      )}
      {confirmClear && (
        <ClearTransfers
          close={() => askClear(false)}
          count={history.length}
          clear={() => {
            record([])
            toast(t('已清除记录', 'History cleared'))
          }}
        />
      )}
      {monitor && narrow && root && <ServerResources base={base} close={() => showMonitor(false)} />}
      {network.modal}
      {itemTools.dialog(root ? newest : nodes)}
      {outgoing && (
        <TransferSheet
          items={outgoing}
          base={base}
          close={() => pickReceiver(undefined)}
          sent={trackSent}
          done={(count) => {
            pickReceiver(undefined)
            select(null)
            toast(t('已传输 ' + count + ' 个文件', 'Sent ' + count + ' file' + (count === 1 ? '' : 's')))
          }}
        />
      )}
      {newShare && root && (
        <NewShare
          base={base}
          native={newShare.native}
          host={network.current.name}
          close={cancelShare}
          done={(created) => {
            cancelShare()
            search('')
            refreshHere()
            toast(t('已添加共享文件夹 · ', 'Shared folder added · ') + created.name)
          }}
        />
      )}
      {create && (
        <Modal
          title={create.kind === 'folder' ? t('新建文件夹', 'New folder') : t('新建文件', 'New file')}
          close={() => !making && setCreate(undefined)}
          childrenTop={
            <IconButton
              className="primary-round"
              label={t('保存', 'Save')}
              icon={Check}
              onClick={makeItem}
              disabled={making || !name.trim()}
            />
          }
        >
          <form
            className="name-form"
            onSubmit={(e) => {
              e.preventDefault()
              void makeItem()
            }}
          >
            {create.kind === 'folder' ? (
              <FolderArt />
            ) : (
              <FilePlus2 className="new-file-symbol" size={54} strokeWidth={1.3} />
            )}
            <GlassInput
              size="lg"
              className="pf-field"
              clearable={false}
              disabled={making}
              aria-label={t('名称', 'Name')}
              data-initial="0"
              value={name}
              onValueChange={(next) => {
                type(next)
                formFail('')
              }}
              placeholder={
                create.kind === 'folder' ? t('文件夹名称', 'Folder name') : t('文件名称.txt', 'File name.txt')
              }
            />
            {formError && (
              <span role="alert" className="error">
                {formError}
              </span>
            )}
          </form>
        </Modal>
      )}
    </div>
  )
}
