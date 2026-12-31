import { RefreshButton } from '@/GlassUI'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { useState, useEffect, useCallback, useRef } from 'react'
import {
  Check,
  ChevronRight,
  ArrowUp,
  RefreshCw,
  Plus,
  FolderOpen,
  Pencil,
  Trash2,
  Settings2,
  Share2,
} from 'lucide-react'
import { DeviceArt } from '../Art'
import { DeviceIcon, forgetWallpaper } from './DeviceIcon'
import { anchor, Confirm, Modal, IconButton, useT } from '../controls'
import type { PopupState, MenuAction } from '../controls'
import type { Device } from '../model'
import { moveVisible } from '../useDeviceReorder'
import type { DeviceActions } from '../Views'
import type { Status, Roster, Peer } from './api'
import { request, message, address } from './api'
import type { Desk } from './Panel'

type Options = {
  status: Status
  desk?: Desk
  peer?: Peer
  selectPeer: (peer?: Peer, route?: string, connection?: Status) => void
  checkPeer: (peer: Peer) => void
  onAdded: () => void
  choose: () => void
  refresh: () => void
  menu: (m: PopupState | undefined) => void
  toast: (msg: string) => void
}
type OnPhone = { order?: string[]; extra: Peer[]; hidden: string[]; names?: Record<string, string> }
function validLabel(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    [...v].length <= 40 &&
    !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/.test(v)
  )
}
function favorites(): OnPhone {
  try {
    const obj = JSON.parse(localStorage.getItem('pf.servers') || '{}')
    if (Array.isArray(obj.extra) && Array.isArray(obj.hidden))
      return {
        extra: obj.extra.filter((p: Peer) => address(p)),
        hidden: obj.hidden,
        order: Array.isArray(obj.order)
          ? obj.order.filter((id: unknown) => typeof id === 'string')
          : undefined,
        names: obj.names && typeof obj.names === 'object' ? obj.names : undefined,
      }
  } catch {
    /* No stored shortcuts. */
  }
  return { extra: [], hidden: [] }
}
const empty: Roster = { saved: [], found: [], offline: false }
export function useNetwork({
  status,
  desk,
  peer,
  selectPeer,
  checkPeer,
  choose,
  refresh,
  menu,
  toast,
  onAdded,
}: Options) {
  const t = useT()
  const [links, set] = useState<Roster>(empty)
  const [pendingOrder, previewOrder] = useState<string[]>()
  const orderQueue = useRef(Promise.resolve())
  const orderRevision = useRef(0)
  const [ready, markReady] = useState(false)
  const [local, save] = useState(favorites)
  const [opened, open] = useState(false)
  const [editing, edit] = useState<Peer>()
  const [renaming, rename] = useState<Peer>()
  const [alias, setAlias] = useState('')
  const [remove, forget] = useState<Peer>()
  const [port, input] = useState('')
  const [error, fail] = useState('')
  const [manual, enter] = useState('')
  const [problem, warn] = useState('')
  const [saving, store] = useState(false)
  const [loading, load] = useState(false)
  const flight = useRef<AbortController | null>(null)
  const manager = !!desk
  // A phone follows direct, same-account Tailscale links. Keep one entry
  // point and accept the return address only after a roster match.
  const [returnHint] = useState(() =>
    manager ? '' : new URLSearchParams(location.hash.split('?')[1]).get('home') || '',
  )
  const endpoint = manager ? '/api/manage/' : '/api/'
  const host = desk?.status.device || status.device
  const node: Peer = {
    id: 'host',
    name: host.name,
    alias: host.alias,
    machine: host.machine,
    address: host.ip || t('本机', 'This computer'),
    online: !!host.ip,
    port: desk?.state.port || Number(location.port),
  }
  const discover = opened || (!manager && (local.extra.length > 0 || !!returnHint))
  const reload = useCallback(
    async (force = false) => {
      if (flight.current && !force) return
      flight.current?.abort()
      const ctrl = new AbortController()
      flight.current = ctrl
      if (force) load(true)
      const timer = setTimeout(() => ctrl.abort(), 12500)
      try {
        const revision = orderRevision.current
        const next = await request<Roster>(
          endpoint + 'devices?discover=' + (discover ? 1 : 0) + '&refresh=' + (force ? 1 : 0),
          undefined,
          ctrl.signal,
        )
        if (ctrl === flight.current) {
          set((prev) => {
            const roster = revision === orderRevision.current ? next : { ...next, order: prev.order }
            return JSON.stringify(prev) === JSON.stringify(roster) ? prev : roster
          })
          fail(
            next.offline ? t('请检查本机的 Tailscale 连接。', 'Please check your Tailscale connection.') : '',
          )
        }
      } catch (e) {
        if (ctrl === flight.current) {
          fail(message(e))
          set((prev) => ({
            ...prev,
            offline: true,
            saved: prev.saved.map((v) => ({ ...v, online: false })),
            found: [],
          }))
        }
      } finally {
        if (ctrl === flight.current) {
          flight.current = null
          load(false)
          markReady(true)
        }
        clearTimeout(timer)
      }
    },
    [endpoint, discover, t],
  )
  useEffect(() => {
    void reload(opened)
    const poll = () => {
      if (!document.hidden) void reload()
    }
    const timer = setInterval(poll, 18000)
    window.addEventListener('online', poll)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', poll)
      document.removeEventListener('visibilitychange', poll)
      flight.current?.abort()
      flight.current = null
    }
  }, [reload, opened])
  const merged = manager
    ? links.saved
    : links.saved.filter((v) => !local.hidden.includes(v.id) && !local.extra.some((x) => x.id === v.id))
  if (!manager)
    for (const stored of local.extra) {
      const current = [...links.saved, ...links.found].find((p) => p.id === stored.id)
      // Only the desktop can authorize a custom icon endpoint. A phone-only
      // shortcut on another port must not query a different service.
      merged.push(
        current
          ? { ...current, port: stored.port, skipWallpaper: current.port !== stored.port }
          : { ...stored, online: false },
      )
    }
  const originPeer = [...links.saved, ...links.found].find(
    (p) => p.address === returnHint.split(':')[0] && p.online,
  )
  const returnHome = originPeer ? address({ ...originPeer, port: Number(returnHint.split(':')[1]) }) : ''
  const [arrivalName] = useState(() => new URLSearchParams(location.hash.split('?')[1]).get('label'))
  const devices = [node, ...merged].map((v) => {
    const localName = !manager && local.names?.[v.id]
    const entry = returnHome && v.id === 'host' && validLabel(arrivalName) ? arrivalName : ''
    const label = (validLabel(localName) && localName) || entry || v.alias
    return { ...v, original: v.original || v.name, name: label || v.original || v.name }
  })
  const displayName = peer
    ? devices.find((v) => v.id === peer.id)?.alias ||
      status.device.alias ||
      status.device.name ||
      peer.original ||
      peer.name
    : devices[0].name
  const found = [...links.found, ...links.saved].filter((i) => !devices.some((d) => d.id === i.id))
  function persist(obj: OnPhone) {
    save(obj)
    try {
      localStorage.setItem('pf.servers', JSON.stringify(obj))
    } catch {
      toast(t('仅在本次打开期间保留', 'Saved for this session only'))
    }
  }
  function devicesPanel(d?: Peer) {
    edit(d)
    input(d ? String(d.port) : '8787')
    enter('')
    warn('')
    open(true)
  }
  function addManually() {
    // Resolve text only against verified, same-owner Tailscale computer IDs.
    // Never turn a pasted URL into an arbitrary outbound request.
    const match = /^(?:http:\/\/)?([^:/?#@\\]+?)(?::(\d{1,5}))?\/?(?:#.*)?$/i.exec(manual.trim())
    const key = match?.[1].toLowerCase()
    const candidates = [...devices, ...found].filter(
      (p) => p.address === key || p.name.toLowerCase() === key || p.original?.toLowerCase() === key,
    )
    if (candidates.length > 1)
      return warn(t('有同名设备，请输入 Tailscale IP。', 'Multiple matches. Enter the Tailscale IP.'))
    const device = candidates[0]
    if (!device)
      return warn(
        t(
          '未找到这台电脑。请核对同一账号的 Tailscale IP 或设备名。',
          'No match. Check the Tailscale IP or device name on this account.',
        ),
      )
    if (devices.some((p) => p.id === device.id))
      return warn(t('这台设备已在主页。', 'Already on the home screen.'))
    void change(device, false, match?.[2] ? Number(match[2]) : device.port)
  }
  async function change(d: Peer, unlink = false, newPort = d.port) {
    if (saving) return
    const value = { ...d, port: newPort }
    if (!unlink && !address(value)) {
      warn(t('端口应在 1024 到 65535 之间。', 'Port must be 1024–65535.'))
      return
    }
    store(true)
    try {
      if (manager) {
        await request(endpoint + (unlink ? 'unlink' : 'link'), { id: value.id, port: value.port })
        await reload(true)
      } else {
        const extra = local.extra.filter((i) => i.id !== d.id)
        const hidden = local.hidden.filter((i) => i !== d.id)
        if (unlink) hidden.push(d.id)
        else extra.push({ ...value, name: value.original || value.name })
        const names = { ...local.names }
        if (unlink) delete names[d.id]
        persist({
          extra,
          hidden,
          names,
          order: unlink ? local.order?.filter((id) => id !== d.id) : local.order,
        })
      }
      if (unlink || newPort !== d.port) forgetWallpaper(d.id)
      open(false)
      if (!unlink && !devices.some((p) => p.id === d.id)) {
        onAdded()
        toast(t('已添加到主页', 'Added to home'))
      }
      if (peer?.id === d.id) selectPeer()
    } catch (e) {
      if (unlink) toast(message(e))
      else warn(message(e))
    } finally {
      store(false)
    }
  }
  async function saveName() {
    if (!renaming || saving) return
    const name = alias.trim()
    if (!validLabel(name))
      return warn(t('名称最多 40 个字符，请使用单行文字。', 'Use a single line of up to 40 characters.'))
    store(true)
    try {
      if (desk) {
        await request('/api/manage/alias', { id: renaming.id, name })
        if (renaming.id === 'host') await desk.reload()
        else await reload(true)
      } else {
        const names = { ...local.names }
        if (name) names[renaming.id] = name
        else delete names[renaming.id]
        persist({ ...local, names })
      }
      rename(undefined)
    } catch (e) {
      warn(message(e))
    } finally {
      store(false)
    }
  }
  function visit(d: Peer) {
    if (d.id === (peer?.id || 'host')) {
      choose()
      return
    }
    if (d.id === 'host') {
      selectPeer()
      return
    }
    checkPeer(d)
    if (!d.online) void reload(true)
  }
  function enterPeer(d: Peer, connection?: Status) {
    if (manager) {
      if (connection) selectPeer(d, undefined, connection)
      return
    }
    const target = address(d)
    if (target) {
      const origin = returnHome || address(node)
      const hint = origin ? '?home=' + encodeURIComponent(new URL(origin).host) : ''
      const label = hint && d.name !== d.original ? '&label=' + encodeURIComponent(d.name) : ''
      location.assign(target + '#/files' + hint + label)
    }
  }
  // Keep the home connection distinct from display order. Links, transfers
  // and return navigation must still use the real host after a reorder.
  const order = manager ? (pendingOrder ?? links.order) : local.order
  const rank = new Map(order?.map((id, i) => [id, i]))
  const orderedDevices = order
    ? devices.slice().sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
    : devices
  const actions: DeviceActions = {
    reorder: (visible) => {
      const ids = moveVisible(orderedDevices, visible).map((d) => d.id)
      if (!manager) {
        persist({ ...local, order: ids })
        return
      }
      previewOrder(ids)
      // Preserve the user's last drop when consecutive saves overlap a poll.
      const revision = ++orderRevision.current
      orderQueue.current = orderQueue.current.then(async () => {
        try {
          await request(endpoint + 'order', { ids })
          set((prev) => ({ ...prev, order: ids }))
        } catch (e) {
          if (revision === orderRevision.current) toast(message(e))
        } finally {
          if (revision === orderRevision.current) {
            ++orderRevision.current
            previewOrder(undefined)
          }
        }
      })
    },
    open: (d) => visit(d as Peer),
    dismissMenu: () => menu(undefined),
    rename: (d) => {
      setAlias(d.name)
      warn('')
      rename(d as Peer)
    },
    remove: (d) => {
      if (d.id !== 'host') forget(d as Peer)
    },
    menu: (d, pt, floating) => {
      const current = d as Peer
      const items: MenuAction[] = [
        { icon: FolderOpen, label: t('打开', 'Open'), run: () => visit(current) },
        {
          icon: Pencil,
          label: t('重命名', 'Rename'),
          run: () => actions.rename(d),
        },
        {
          icon: RefreshCw,
          label: t('刷新设备', 'Refresh devices'),
          run: () => {
            void reload(true)
            refresh()
          },
        },
      ]
      if (d.id === 'host' && desk)
        items.push({ icon: Share2, label: t('共享设置', 'Sharing'), run: desk.configure })
      if (d.id !== 'host')
        items.push(
          { icon: Settings2, label: t('连接设置', 'Connection settings'), run: () => devicesPanel(current) },
          { icon: Trash2, label: t('移除设备', 'Remove device'), danger: true, run: () => actions.remove(d) },
        )
      menu({ ...pt, floating, items })
    },
  }
  const existing = editing && devices.some((p) => p.id === editing.id)
  const modal = (
    <>
      {opened && (
        <Modal
          close={() => open(false)}
          title={existing ? t('连接设置', 'Connection settings') : t('添加设备', 'Add device')}
          childrenTop={
            <RefreshButton
              label={t('刷新设备', 'Refresh devices')}
              busy={loading}
              disabled={saving}
              refresh={() => {
                warn('')
                return reload(true)
              }}
            />
          }
        >
          <div className="sheet-body device-picker">
            {editing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void change(editing, false, Number(port))
                }}
              >
                <div className="pref-card">
                  <div className="pref-line">
                    {existing ? <DeviceIcon device={editing} /> : <DeviceArt machine={editing.machine} />}
                    <span className="two-lines">
                      <strong>{editing.name}</strong>
                      <small>{editing.address}</small>
                    </span>
                  </div>
                  <label className="pref-line">
                    {t('端口', 'Port')}
                    <input
                      className="number-entry"
                      inputMode="numeric"
                      value={port}
                      onChange={(e) => input(e.target.value.replace(/\D/g, '').slice(0, 5))}
                    />
                  </label>
                </div>
                <button className="primary-action" disabled={saving || !port}>
                  <Check size={17} />
                  {existing ? t('保存', 'Save') : t('添加到主页', 'Add to home')}
                </button>
              </form>
            ) : (
              <>
                <form
                  className="direct-add"
                  onSubmit={(e) => {
                    e.preventDefault()
                    addManually()
                  }}
                >
                  <GlassInput
                    size="md"
                    className="pf-field"
                    clearable={false}
                    aria-label={t('设备地址', 'Device address')}
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    placeholder={t('Tailscale IP 或设备名', 'Tailscale IP or name')}
                    value={manual}
                    maxLength={512}
                    onValueChange={(next) => {
                      enter(next)
                      warn('')
                    }}
                  />
                  <IconButton
                    type="submit"
                    label={t('添加到主页', 'Add to home')}
                    icon={ArrowUp}
                    className="primary-round"
                    disabled={saving || loading || !manual.trim()}
                  />
                </form>
                {problem && (
                  <p role="alert" className="live-error">
                    {problem}
                  </p>
                )}
                <h3>{t('发现设备', 'Discovered devices')}</h3>
                <div className="pref-card">
                  {found.map((p) => (
                    <div className="pref-line" key={p.id}>
                      <button className="grow" onClick={() => devicesPanel(p)}>
                        <DeviceArt machine={p.machine} />
                        <span className="two-lines">
                          <strong>{p.name}</strong>
                          <small>{p.address}</small>
                        </span>
                        <i
                          aria-label={p.online ? t('在线', 'Online') : t('离线', 'Offline')}
                          className={'status ' + (p.online ? 'on' : '')}
                        />
                      </button>
                      <IconButton
                        label={t('添加到主页', 'Add to home') + ' · ' + p.name}
                        icon={Plus}
                        size={20}
                        onClick={() => void change(p)}
                        disabled={saving}
                      />
                    </div>
                  ))}
                  {!found.length && (
                    <div className="pref-line muted">
                      {loading ? t('正在刷新…', 'Refreshing…') : t('暂无新设备', 'No new devices')}
                    </div>
                  )}
                </div>
                {merged.length > 0 && (
                  <>
                    <h3>{t('已添加', 'Added')}</h3>
                    <div className="pref-card">
                      {merged.map((p) => (
                        <div className="pref-line" key={p.id}>
                          <button className="grow" onClick={() => devicesPanel(p)}>
                            <DeviceIcon device={p} />
                            <span className="two-lines">
                              <strong>{p.name}</strong>
                              <small>
                                {p.address}:{p.port}
                              </small>
                            </span>
                            <ChevronRight size={14} />
                          </button>
                          <IconButton
                            icon={Trash2}
                            size={17}
                            label={t('移除设备', 'Remove device') + ' · ' + p.name}
                            onClick={() => forget(p)}
                          />
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
            {editing && problem && (
              <p role="alert" className="live-error">
                {problem}
              </p>
            )}
            {error && (
              <p role="alert" className="live-error">
                {error}
              </p>
            )}
          </div>
        </Modal>
      )}
      {renaming && (
        <Modal
          title={t('设备名称', 'Device name')}
          close={() => rename(undefined)}
          childrenTop={
            <IconButton
              icon={Check}
              label={t('保存', 'Save')}
              className="primary-round"
              disabled={saving}
              onClick={() => void saveName()}
            />
          }
        >
          <form
            className="name-form device-name"
            onSubmit={(e) => {
              e.preventDefault()
              void saveName()
            }}
          >
            <DeviceIcon device={renaming} />
            <GlassInput
              size="lg"
              className="pf-field"
              clearable={false}
              aria-label={t('显示名称', 'Display name')}
              data-initial="0"
              type="text"
              maxLength={80}
              autoComplete="off"
              spellCheck={false}
              value={alias}
              onValueChange={(next) => setAlias(next)}
              placeholder={renaming.original || renaming.name}
            />
            <div className="device-name-foot">
              <span className="truncate">{renaming.address}</span>
              <button type="button" className="text-btn" onClick={() => setAlias('')}>
                {t('恢复默认', 'Reset name')}
              </button>
            </div>
            {problem && (
              <p role="alert" className="clip-error">
                {problem}
              </p>
            )}
          </form>
        </Modal>
      )}
      {remove && (
        <Confirm
          close={() => forget(undefined)}
          prompt={{
            title: t('移除设备', 'Remove device'),
            path: remove.name,
            detail: t(
              '仅从设备列表移除，不影响对方电脑上的文件和共享设置。',
              'This only removes the shortcut. Files and sharing settings are kept.',
            ),
            accept: t('移除', 'Remove'),
            danger: true,
            run: () => void change(remove, true),
          }}
        />
      )}
    </>
  )
  return {
    displayName,
    enterPeer,
    ready,
    devices,
    orderedDevices,
    returnHome,
    actions,
    modal,
    add: () => devicesPanel(),
    reload,
    loading,
    current: devices.find((d) => d.id === (peer?.id || 'host')) || node,
    options: (e: React.MouseEvent<HTMLElement>, d: Device) => actions.menu(d, anchor(e), false),
  }
}
