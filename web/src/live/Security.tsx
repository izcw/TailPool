import { useEffect, useState } from 'react'
import { ShieldCheck, ChevronRight, RefreshCw } from 'lucide-react'
import { SettingSelect, SettingSwitch } from '../GlassUI'
import { Modal, useT } from '../controls'
import { request, message } from './api'

type Peer = { id: string; name: string; online: boolean; route?: string }
type Event = { at: number; action: string; peer: string; name: string; status: number }
type Summary = {
  devices?: Peer[]
  rules?: Record<string, string>
  events?: Event[]
  offline: boolean
  disk: boolean
  version: string
}
const route = '/api/manage/security'
const actionLabels: Record<string, string> = {
  trash: '移入回收站',
  edit: '编辑',
  restore: '恢复',
  rename: '重命名',
  move: '移动',
  'move-between': '跨目录移动',
  copy: '复制',
  upload: '上传',
  'upload-live': '实况上传',
  'upload-part': '完成分段上传',
  folder: '新建目录',
  transfer: '发起传输',
  'share-folder': '共享目录',
  'edit-share': '编辑共享文件夹',
  destination: '创建接收目录',
}
function enabled(key: string) {
  try {
    return localStorage.getItem('tailpool.' + key) === 'on'
  } catch {
    return false
  }
}
function store(key: string, value: boolean) {
  try {
    localStorage.setItem('tailpool.' + key, value ? 'on' : 'off')
  } catch {
    /* Session-only. */
  }
}
type Release = { version: string; tag: string }
function newer(info: Release) {
  const [a, b] = [info.tag, info.version].map((v) => v.replace(/^v/, '').split('.').map(Number))
  const i = a.findIndex((n, j) => n !== b[j])
  return i !== -1 && a[i] > b[i]
}
const releases = 'https://github.com/izcw/TailPool/releases/tag/'
export function useUpdates(local: boolean) {
  const [latest, set] = useState<Release>()
  useEffect(() => {
    if (!local) return
    const check = async () => {
      try {
        if (
          !enabled('auto') ||
          document.hidden ||
          Date.now() - Number(localStorage.getItem('tailpool.checked') || 0) < 86400000
        )
          return
        const info = await request<Release>('/api/manage/updates')
        if (newer(info)) set(info)
        localStorage.setItem('tailpool.checked', String(Date.now()))
      } catch {
        /* Automatic checks do not interrupt offline file operations. */
      }
    }
    const start = setTimeout(check, 8000)
    const timer = setInterval(check, 3600000)
    return () => {
      clearTimeout(start)
      clearInterval(timer)
    }
  }, [local])
  return latest
}
export function Security() {
  const t = useT()
  const [open, show] = useState(false)
  const [error, fail] = useState('')
  const [busy, lock] = useState(false)
  const [log, tab] = useState(false)
  const [data, set] = useState<Summary>()
  const [ms, elapsed] = useState(0)
  const [auto, toggle] = useState(() => enabled('auto'))
  const [notifications, notify] = useState(() => enabled('notify'))
  const [info, release] = useState<Release>()
  async function fetchData(body?: object) {
    lock(true)
    fail('')
    try {
      if (body) await request(route, body)
      const start = performance.now()
      set(await request<Summary>(route))
      elapsed(Math.round(performance.now() - start))
    } catch (e) {
      fail(message(e))
    } finally {
      lock(false)
    }
  }
  async function update() {
    lock(true)
    fail('')
    try {
      release(await request<Release>('/api/manage/updates'))
    } catch (e) {
      fail(message(e))
    } finally {
      lock(false)
    }
  }
  const peers = new Map((data?.devices || []).map((d) => [d.id, d]))
  for (const id of Object.keys(data?.rules || {}))
    if (!peers.has(id)) peers.set(id, { id, name: id, online: false })
  const label = t('权限与活动记录', 'Access and activity')
  const cache = t('缓存缩略图到本机', 'Cache thumbnails on disk')
  const notification = t('后台上传完成通知', 'Background upload notifications')
  const updates = t('每天检查新版本', 'Check for updates daily')
  return (
    <>
      <button
        className="pref-line"
        aria-label={label}
        onClick={() => {
          show(true)
          void fetchData()
        }}
      >
        <ShieldCheck size={20} />
        <span className="two-lines">
          <strong>{label}</strong>
          <small>{t('设备权限、缓存和版本更新', 'Devices, cache and updates')}</small>
        </span>
        <ChevronRight size={17} />
      </button>
      {open && (
        <Modal title={label} close={() => show(false)}>
          <div className="sheet-body tp-panes">
            <div className="tp-buttons">
              <button aria-pressed={!log} onClick={() => tab(false)}>
                {t('设备', 'Devices')}
              </button>
              <button aria-pressed={log} onClick={() => tab(true)}>
                {t('活动记录', 'Activity')}
              </button>
              <button disabled={busy} aria-label={t('刷新', 'Refresh')} onClick={() => void fetchData()}>
                <RefreshCw size={16} />
              </button>
            </div>
            {error && <small role="alert">{error}</small>}
            {busy && <small>{t('正在更新…', 'Updating…')}</small>}
            {log ? (
              <>
                <small>
                  {t('仅本机可见，最多保留 200 条操作记录。', 'Only on this computer. Last 200 operations.')}
                </small>
                <button
                  disabled={busy || !data?.events?.length}
                  onClick={() => {
                    if (window.confirm(t('清除本机活动记录？', 'Clear activity on this computer?')))
                      void fetchData({ action: 'clear' })
                  }}
                >
                  {t('清除记录', 'Clear activity')}
                </button>
                {(data?.events || []).map((e, i) => (
                  <div className="tp-row" key={i}>
                    <span>
                      {t(actionLabels[e.action] || e.action, e.action)} · {e.name}
                      <small>
                        {peers.get(e.peer)?.name || e.peer} · {new Date(e.at).toLocaleString()}
                      </small>
                    </span>
                    <small>{e.status}</small>
                  </div>
                ))}
              </>
            ) : (
              data && (
                <>
                  <small>
                    {data.offline
                      ? t('Tailscale 未连接', 'Tailscale offline')
                      : t('本机读取设备列表', 'Local roster query') + ' · ' + ms + ' ms'}{' '}
                    ·{' '}
                    {t(
                      '设备权限与文件夹权限取更严格的一项。受限设备不能使用剪贴板、新建共享或发起转发。',
                      'The stricter permission applies. Limited devices cannot access clipboard, create shares or forward files.',
                    )}
                  </small>
                  {[...peers.values()].map((d) => (
                    <div className="tp-row" key={d.id}>
                      <span>
                        {d.name}
                        <small>
                          {d.online
                            ? d.route === 'direct'
                              ? t('直连', 'Direct')
                              : d.route === 'relay'
                                ? t('有中继节点', 'Relay available')
                                : t('在线', 'Online')
                            : t('离线', 'Offline')}{' '}
                          · {d.id}
                        </small>
                      </span>
                      <SettingSelect
                        label={d.name}
                        disabled={busy}
                        value={data.rules?.[d.id] || 'inherit'}
                        change={(rule) =>
                          void fetchData({ action: 'access', id: d.id, rule: rule === 'inherit' ? '' : rule })
                        }
                        choices={[
                          ['inherit', t('跟随共享', 'Inherit')],
                          ['read', t('只读', 'Read only')],
                          ['upload', t('可上传', 'Upload')],
                          ['off', t('禁止访问', 'Block')],
                        ]}
                      />
                    </div>
                  ))}
                  <div className="tp-row">
                    <span>
                      {cache}
                      <small>256 px · 128 MiB · {t('7 天', '7 days')}</small>
                    </span>
                    <SettingSwitch
                      label={cache}
                      on={data.disk}
                      disabled={busy}
                      change={() => void fetchData({ action: 'cache', enabled: !data.disk })}
                    />
                  </div>
                  <button disabled={busy} onClick={() => void fetchData({ action: 'purge' })}>
                    {t('清除磁盘缩略图', 'Clear cached thumbnails')}
                  </button>
                  {typeof Notification !== 'undefined' && (
                    <div className="tp-row">
                      {notification}
                      <SettingSwitch
                        label={notification}
                        on={notifications}
                        change={async () => {
                          const on = !notifications && (await Notification.requestPermission()) === 'granted'
                          store('notify', on)
                          notify(on)
                        }}
                      />
                    </div>
                  )}
                  <div className="tp-row">
                    <span>
                      TailPool {data.version}
                      <small>{updates} · GitHub Releases</small>
                    </span>
                    <SettingSwitch
                      label={updates}
                      on={auto}
                      change={() => {
                        store('auto', !auto)
                        toggle(!auto)
                        if (!auto) void update()
                      }}
                    />
                  </div>
                  <button disabled={busy} onClick={() => void update()}>
                    {t('检查更新', 'Check for updates')}
                  </button>
                  {info &&
                    (newer(info) ? (
                      <a href={releases + info.tag} target="_blank" rel="noreferrer">
                        {t('查看新版', 'View release')} {info.tag}
                      </a>
                    ) : (
                      <small>{t('没有更新版本', 'Up to date')}</small>
                    ))}
                </>
              )
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
