import { RefreshButton } from '@/GlassUI'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Send, Check, FolderOpen, X } from 'lucide-react'
import { GlassActionButton } from '@/components/liquid-glass/glass-action-button'
import { GlassButton } from '@/components/liquid-glass'
import { Modal, IconButton, useT } from '../controls'
import { FolderArt } from '../Art'
import { DeviceIcon } from './DeviceIcon'
import { fileSize } from '../model'
import { ApiError, request, sendTransfer, params, message, type Peer, type Roster, type Receipt } from './api'
import type { LiveItem } from './Items'
import './transfer-sheet.css'

type Root = { id: string; name: string }
type Cursor = { peer?: Peer; root?: Root; parts: string[] }
type FolderPage = { folders: string[]; next: number }
type Listing = { peers?: Peer[]; roots?: Root[]; page?: FolderPage }
type Progress = { index: number; loaded: number }
export type SentFile = { item: LiveItem; peer: Peer; root: Root; parts: string[]; receipt: Receipt }
type Props = {
  items: LiveItem[]
  base: string
  close: () => void
  sent: (entry: SentFile) => void
  done: (count: number) => void
}

export function TransferSheet({ items, base, close, sent, done }: Props) {
  const t = useT()
  const [cursor, open] = useState<Cursor>({ parts: [] })
  const { peer, root, parts } = cursor
  const [listing, show] = useState<Listing>({})
  const [loading, load] = useState(true)
  const [revision, reload] = useState(0)
  const [offset, more] = useState(0)
  const [error, fail] = useState('')
  const [progress, advance] = useState<Progress>()
  const [finished, finish] = useState(false)
  const sending = useRef<AbortController | undefined>(undefined)
  const received = useRef(new Set<string>())
  const list = useRef<HTMLDivElement>(null)
  const title = peer ? peer.alias || peer.name : t('选择设备', 'Choose a device')
  const total = items.reduce((n, i) => n + (i.size || 0), 0)
  function visit(next: Cursor) {
    if (sending.current) return
    load(true)
    fail('')
    show({})
    more(0)
    open(next)
    list.current?.scrollTo(0, 0)
  }
  function back() {
    if (parts.length) visit({ ...cursor, parts: parts.slice(0, -1) })
    else if (root) visit({ peer, parts: [] })
    else visit({ parts: [] })
  }
  useEffect(() => {
    const ctrl = new AbortController()
    load(true)
    fail('')
    const timer = window.setTimeout(() => ctrl.abort(), 22000)
    let active = true
    async function read() {
      const signal = ctrl.signal
      try {
        if (!peer) {
          const data = await request<Roster>(
            base + 'devices?discover=1&refresh=' + (revision ? 1 : 0),
            undefined,
            signal,
          )
          const peers = [
            ...new Map([...(data.saved || []), ...(data.found || [])].map((p) => [p.id, p])).values(),
          ]
          if (active) show({ peers: peers.sort((a, b) => Number(b.online) - Number(a.online)) })
        } else if (!root) {
          const data = await request<{ shares: Root[] }>(
            base + 'destination?target=' + encodeURIComponent(peer.id),
            undefined,
            signal,
          )
          if (active) show({ roots: data.shares || [] })
        } else {
          const page = await request<FolderPage>(
            base +
              'destination?' +
              params(root.id, parts.join('/'), { target: peer.id, offset: String(offset) }),
            undefined,
            signal,
          )
          if (active)
            show((prev) => ({
              page: {
                ...page,
                folders: offset
                  ? [...new Set([...(prev.page?.folders || []), ...page.folders])]
                  : page.folders,
              },
            }))
        }
      } catch (e) {
        if (active) fail(message(e))
      } finally {
        clearTimeout(timer)
        if (active) load(false)
      }
    }
    void read()
    return () => {
      active = false
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [base, cursor, offset, revision])
  useEffect(
    () => () => {
      sending.current?.abort()
      sending.current = undefined
    },
    [],
  )

  async function transfer() {
    if (!root || !peer || sending.current || loading || !listing.page) return
    const ctrl = (sending.current = new AbortController())
    fail('')
    let firstError = ''
    try {
      for (const [index, item] of items.entries()) {
        if (received.current.has(item.id)) continue
        if (ctrl.signal.aborted) return
        const tick = (loaded: number) => {
          if (!ctrl.signal.aborted) advance({ index, loaded })
        }
        tick(0)
        try {
          const receipt = await sendTransfer(
            base + 'transfer?' + params(item.root, ''),
            {
              path: item.parts.join('/'),
              size: item.size || 0,
              changed: item.changed,
              target: peer.id,
              destShare: root.id,
              destPath: parts.join('/'),
            },
            ctrl.signal,
            tick,
          )
          received.current.add(item.id)
          sent({ item, peer, root, parts, receipt })
        } catch (err) {
          if (ctrl.signal.aborted) return
          if (!firstError) firstError = item.name + ' · ' + message(err)
          // A naming conflict only affects that file. Stop on connectivity
          // and permission failures without sending the rest of the list.
          if (!(err instanceof ApiError && err.status === 409)) break
        }
      }
      if (firstError) {
        const count = received.current.size
        fail(
          (items.length > 1
            ? t('已传输 ' + count + ' / ' + items.length + ' 项', 'Sent ' + count + ' / ' + items.length) +
              ' · '
            : '') + firstError,
        )
        throw new Error(firstError)
      }
      finish(true)
    } finally {
      if (sending.current === ctrl) {
        sending.current = undefined
        advance(undefined)
      }
    }
  }
  const sendingItem = progress && items[progress.index]
  const path = [root?.name, ...parts].filter(Boolean).join(' / ')
  const inactive = !!progress || finished
  const empty =
    !error &&
    !loading &&
    (!peer && !listing.peers?.length
      ? t(
          '没有发现其他设备，请检查 Tailscale 和对方的共享设置。',
          'No other devices found. Check Tailscale and sharing on the receiving computer.',
        )
      : peer && !root && !listing.roots?.length
        ? t('这台设备没有可写入的共享文件夹。', 'This computer has no writable shared folders.')
        : root && !listing.page?.folders.length
          ? t('没有子文件夹', 'No subfolders')
          : '')
  return (
    <Modal
      className="transfer-sheet"
      title={t('传输', 'Transfer')}
      close={finished ? () => done(received.current.size) : close}
      childrenTop={
        !inactive && (
          <RefreshButton
            label={t('刷新', 'Refresh')}
            busy={loading}
            refresh={() => {
              more(0)
              reload((v) => v + 1)
            }}
          />
        )
      }
    >
      <div className="sheet-body">
        <div className="send-summary">
          <Send size={15} aria-hidden />
          <strong className="truncate" title={items[0].name}>
            {items.length === 1 ? items[0].name : t(items.length + ' 个文件', items.length + ' files')}
          </strong>
          <span>{fileSize(total)}</span>
        </div>
        <div className="destination-head">
          {peer && !inactive && (
            <IconButton
              label={t('上一级', 'Up one level')}
              glassSize="sm"
              icon={ChevronLeft}
              onClick={back}
            />
          )}
          <span className="two-lines">
            <strong className="truncate">{title}</strong>
            {peer && (
              <small className="truncate" title={path}>
                {root ? path : t('选择共享文件夹', 'Choose a shared folder')}
              </small>
            )}
          </span>
        </div>
        {!inactive && (
          <div className="receiver-list pref-card" ref={list} aria-busy={loading}>
            {listing.peers?.map((d) => (
              <button
                key={d.id}
                className="pref-line"
                disabled={!d.online || loading}
                aria-label={d.alias || d.name}
                onClick={() => visit({ peer: d, parts: [] })}
              >
                <DeviceIcon
                  device={{ ...d, skipWallpaper: !!d.skipWallpaper || !base.includes('/local/') }}
                />
                <span className="two-lines">
                  <strong className="truncate">{d.alias || d.name}</strong>
                  <small>{d.address}</small>
                </span>
                <span className={'send-presence ' + (d.online ? 'online' : '')} />
                <ChevronRight size={15} />
              </button>
            ))}
            {listing.roots?.map((r) => (
              <button
                key={r.id}
                className="pref-line"
                disabled={loading}
                onClick={() => visit({ peer, root: r, parts: [] })}
              >
                <FolderArt />
                <span className="truncate">{r.name}</span>
                <ChevronRight size={15} />
              </button>
            ))}
            {listing.page?.folders.map((name) => (
              <button
                key={name}
                className="pref-line"
                disabled={loading}
                onClick={() => visit({ ...cursor, parts: [...parts, name] })}
              >
                <FolderArt />
                <span className="truncate">{name}</span>
                <ChevronRight size={15} />
              </button>
            ))}
            {!!listing.page?.next && !loading && (
              <button className="text-btn" onClick={() => more(listing.page!.next)}>
                {t('显示更多', 'Show more')}
              </button>
            )}
            {loading && <p role="status">{t('正在读取…', 'Loading…')}</p>}
            {empty && (
              <p>
                <FolderOpen size={23} />
                {empty}
              </p>
            )}
          </div>
        )}
        {progress && sendingItem && (
          <div className="send-status pref-card">
            <span className="truncate">{sendingItem.name}</span>
            <small>
              {progress.index + 1} / {items.length} · {fileSize(progress.loaded)} /{' '}
              {fileSize(sendingItem.size)}
            </small>
            <progress
              aria-label={t('传输进度', 'Transfer progress')}
              max={sendingItem.size || 1}
              value={progress.loaded}
            />
          </div>
        )}
        {finished && (
          <div role="status" className="send-status pref-card success">
            <Check size={24} />
            {t(
              '已传输 ' + received.current.size + ' 个文件',
              'Sent ' + received.current.size + ' file' + (received.current.size === 1 ? '' : 's'),
            )}
          </div>
        )}
        {!!error && (
          <p role="alert" className="live-error">
            {error}
          </p>
        )}
        {root && listing.page && (
          <div className="send-submit">
            {progress && (
              <IconButton label={t('取消传输', 'Cancel transfer')} icon={X} glassSize="md" onClick={close} />
            )}
            {finished ? (
              <GlassButton size="md" onClick={() => done(received.current.size)}>
                {t('完成', 'Done')}
              </GlassButton>
            ) : (
              <GlassActionButton
                icon={<Send />}
                size="md"
                onAction={transfer}
                disabled={loading}
                pendingLabel={t('正在传输', 'Sending')}
                successLabel={t('已传输', 'Sent')}
                errorLabel={t('重试', 'Retry')}
                resetKey={cursor}
              >
                {t('传输到这里', 'Send here')}
              </GlassActionButton>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
