import { RefreshButton } from '@/GlassUI'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  Copy,
  FolderPlus,
  Plus,
  Unlink2,
  TextCursorInput,
  ShieldCheck,
  X,
  Pencil,
  Eye,
  Upload,
} from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { FolderArt } from '../Art'
import { DeviceIcon, refreshWallpaper } from './DeviceIcon'
import { Confirm, IconButton, Modal, useT, Popup, anchor, type PopupState, type Prompt } from '../controls'
import { request, message } from './api'
import type { State, Status, FolderChoice, WallpaperMode } from './api'

type Action =
  'wallpaper' | 'appearance' | 'add' | 'remove' | 'permission' | 'start' | 'stop' | 'autostart' | 'exit'
export type Desk = {
  busy: boolean
  settingsError: string
  autostart: (enabled: boolean) => void
  quit: () => void
  wallpaper: (mode: WallpaperMode) => void
  appearance: (theme: string, language: string) => void
  reload: () => void
  state: State
  status: Status
  configure: () => void
  pick: () => void
  unshare: (id: string) => void
}
export { SettingSwitch as Switch } from '../GlassUI'
import { SettingSelect, SettingSwitch as Switch } from '../GlassUI'
export function CopyAddress({ value }: { value: string }) {
  const t = useT()
  const [copied, set] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      ref.current?.focus()
      ref.current?.select()
      if (!document.execCommand('copy')) return
    }
    set(true)
    window.setTimeout(() => set(false), 1600)
  }
  return (
    <div className="copy-address">
      <input
        ref={ref}
        aria-label={t('访问地址', 'Link')}
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
      />
      <IconButton icon={copied ? Check : Copy} size={17} label={t('复制地址', 'Copy link')} onClick={copy} />
    </div>
  )
}
function ConnectionHint({ host }: { host: State }) {
  const t = useT()
  const issue = host.tailscaleIssue
  if (!issue) return null
  const hint = {
    missing: t(
      '未检测到 Tailscale。安装并登录后，请点右上角刷新。',
      'Install Tailscale and sign in, then refresh this panel.',
    ),
    login:
      host.platform === 'linux'
        ? t(
            'Tailscale 尚未登录。请在终端运行 sudo tailscale up，按提示登录后刷新。',
            'Run sudo tailscale up in a terminal to sign in, then refresh this panel.',
          )
        : t(
            'Tailscale 尚未登录。请打开本机 Tailscale，登录后刷新。',
            'Open Tailscale on this computer and sign in, then refresh this panel.',
          ),
    stopped: t(
      'Tailscale 已断开。请在本机重新连接 Tailscale，然后刷新。',
      'Tailscale is disconnected. Reconnect on this computer, then refresh this panel.',
    ),
    approval: t(
      '这台设备正在等待 Tailscale 网络管理员批准。',
      'This device is waiting for approval from the Tailscale network administrator.',
    ),
    starting: t('Tailscale 正在连接，请稍候。', 'Connecting to Tailscale…'),
    offline: t(
      '无法连接本机的 Tailscale 服务。请先启动服务，然后刷新。',
      'Start the Tailscale service on this computer, then refresh this panel.',
    ),
  }[issue]
  return (
    <div className="tailscale-hint" role="status">
      <span>{hint || host.offline}</span>
      {issue === 'missing' && (
        <GlassButton asChild size="sm" icon={<ArrowUpRight aria-hidden />}>
          <a href="https://tailscale.com/download" target="_blank" rel="noopener noreferrer">
            {t('下载 Tailscale', 'Download Tailscale')}
          </a>
        </GlassButton>
      )}
    </div>
  )
}

export function useHost(local: boolean) {
  const t = useT()
  const [state, setState] = useState<State>()
  const [visible, open] = useState(false)
  const [prompt, ask] = useState<Prompt>()
  const [ended, finish] = useState(false)
  const [busy, work] = useState('')
  const [error, fail] = useState('')
  const [settingsError, settingsFail] = useState('')
  const [path, type] = useState('')
  const [manual, paste] = useState(false)
  const [zoom, enlarge] = useState(false)
  const [adding, menu] = useState<PopupState>()
  const closeAdd = useCallback(() => menu(undefined), [])
  const generation = useRef(0)
  const reload = useCallback(
    async (check = false) => {
      if (!local) return
      const key = ++generation.current
      try {
        const data = await request<State>('/api/manage/state' + (check ? '?check=1' : ''))
        if (generation.current === key) {
          setState((prev) => (JSON.stringify(prev) === JSON.stringify(data) ? prev : data))
        }
      } catch {
        if (generation.current === key) {
          setState(undefined)
          fail(t('请在这台电脑上重新打开 TailPool。', 'Reopen TailPool on this computer.'))
        }
      }
    },
    [local, t],
  )
  useEffect(() => {
    void reload()
  }, [reload])
  useEffect(() => {
    if (!local || ended || busy) return
    const update = () => {
      if (!document.hidden) void reload()
    }
    const timer = setInterval(update, state?.active ? 6000 : 15000)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [local, ended, busy, state?.active, reload])
  const status = useMemo<Status | undefined>(
    () =>
      state
        ? {
            device: state.device || {
              machine: state.platform,
              name: state.hostname || 'TailPool',
              alias: state.alias,
              ip: '',
            },
            shares: state.shares,
            liveUpload: true,
          }
        : undefined,
    [state],
  )
  if (!state || !status || !local) return { reload, ended, error: local ? error : '' }
  const host = state
  const running = host.active || host.pending
  const scope = t(
    '同一 Tailscale 个人账号下且网络策略允许的设备均可访问。',
    'Accessible from devices on this Tailscale account that network rules allow.',
  )
  function configure() {
    fail('')
    open(true)
  }
  async function action(name: Action, data: unknown = {}) {
    ++generation.current
    const inSettings = ['wallpaper', 'appearance', 'autostart', 'exit'].includes(name)
    work(name)
    if (inSettings) settingsFail('')
    else fail('')
    try {
      if (name === 'exit') {
        await request('/api/manage/exit', {})
        finish(true)
        return
      }
      const next = await request<State>('/api/manage/' + name, data)
      setState(next)
      if (name === 'wallpaper') refreshWallpaper(next.wallpaper === 'off')
      if (name === 'add') {
        paste(false)
        type('')
      }
    } catch (e) {
      if (inSettings) settingsFail(message(e))
      else {
        fail(message(e))
        open(true)
      }
      await reload()
    } finally {
      work('')
    }
  }
  function add(raw: string) {
    const path = raw.trim().replace(/^"(.*)"$/, '$1')
    if (!path) return
    const run = () => void action('add', { path, shareNow: running })
    if (!running) {
      run()
      return
    }
    ask({
      title: t('添加共享文件夹', 'Share folder'),
      path,
      detail: scope + t('新文件夹默认为只读。', ' New folders are read-only.'),
      accept: t('只读共享', 'Share read-only'),
      run,
    })
  }
  async function pick() {
    if (busy) return
    fail('')
    work('browse')
    let result = ''
    try {
      result = (await request<{ path: string }>('/api/manage/browse', {})).path
    } catch (e) {
      open(true)
      paste(true)
      fail(message(e))
    } finally {
      work('')
    }
    if (result) add(result)
  }
  function unshare(id: string) {
    const folder = host.shares.find((f) => f.id === id)
    if (!folder) return
    ask({
      title: t('解除共享', 'Stop sharing folder'),
      path: folder.path,
      detail: t(
        '当前传输会中断，文件夹将从列表中移除。电脑上的原文件会保留。',
        'This stops transfers and removes the folder from the list. All original files stay on disk.',
      ),
      accept: t('解除共享', 'Stop sharing'),
      danger: true,
      run: () => void action('remove', { id }),
    })
  }
  function permission(f: FolderChoice, role: string) {
    const run = () => void action('permission', { id: f.id, upload: role !== 'read', edit: role === 'edit' })
    if (role === 'read' || (role === 'upload' && f.edit)) {
      run()
      return
    }
    ask({
      title: role === 'edit' ? t('允许读写', 'Allow editing') : t('允许上传', 'Allow uploads'),
      path: f.path,
      detail:
        role === 'edit'
          ? t(
              '同账号设备可以上传、新建、编辑文本和删除项目。删除的内容和旧版本保存在原目录的 PF-TRASH 中。',
              'Devices on this account may create, upload, edit text and delete. Previous versions and deleted items are kept in PF-TRASH.',
            )
          : t(
              '可以新建和上传。已有文件不能被覆盖或删除。',
              'New files and folders can be added. Existing files cannot be replaced or deleted.',
            ),
      accept: t('允许', 'Allow'),
      run,
    })
  }
  function toggle() {
    if (running) {
      void action('stop')
      return
    }
    const run = () => void action('start', { port: host.port, switch: !!host.identityChanged })
    if (host.identityChanged) {
      ask({
        title: t('切换共享账号', 'Switch account'),
        detail: t(
          '本机 Tailscale 身份已变更。已共享的文件夹将对新账号开放，同账号设备可选择本机目录进行共享。',
          'The saved shares will be available to the new Tailscale account. Devices on the same account can select folders to share.',
        ),
        accept: t('切换并共享', 'Switch and share'),
        run,
      })
    } else run()
  }
  const desk: Desk = {
    busy: !!busy,
    settingsError,
    autostart: (enabled) => void action('autostart', { enabled }),
    quit: () =>
      ask({
        title: t('退出 TailPool', 'Quit TailPool'),
        detail: t(
          '将中断正在进行的传输。再次启动时会恢复当前的共享设置。',
          'Active transfers will stop. Sharing preferences will be restored on launch.',
        ),
        accept: t('退出', 'Quit'),
        run: () => void action('exit'),
        danger: true,
      }),
    wallpaper: (mode) => void action('wallpaper', { mode }),
    reload,
    appearance: (theme, language) => void action('appearance', { theme, language }),
    state: host,
    status,
    configure,
    pick,
    unshare,
  }
  const note = error || (!host.tailscaleIssue && (host.offline || host.notice))
  const panel = (
    <>
      {visible && (
        <Modal
          title={t('共享设置', 'Sharing')}
          className="sharing-sheet"
          close={() => {
            open(false)
            menu(undefined)
            paste(false)
            type('')
            enlarge(false)
          }}
          childrenTop={
            <RefreshButton
              label={t('刷新', 'Refresh')}
              disabled={!!busy}
              refresh={() => {
                fail('')
                return reload(true)
              }}
            />
          }
        >
          <div className="sheet-body sharing-content">
            <div className="pref-card host-card">
              <div className="pref-line host-line">
                <DeviceIcon device={status.device} />
                <span className="two-lines">
                  <strong title={status.device.alias || status.device.name}>
                    {status.device.alias || status.device.name}
                  </strong>
                  <small
                    className={'host-status ' + (host.active ? 'online' : host.pending ? 'waiting' : '')}
                  >
                    {host.active
                      ? t('正在共享', 'Sharing')
                      : host.pending
                        ? t('等待连接', 'Waiting')
                        : t('共享已关闭', 'Sharing off')}
                  </small>
                </span>
                <Switch
                  on={running}
                  label={running ? t('停止共享', 'Stop sharing') : t('开始共享', 'Start sharing')}
                  change={toggle}
                  disabled={
                    !!busy ||
                    (!running &&
                      ((!host.shares.some((f) => f.available) && !host.firstShareReady) || !!host.offline))
                  }
                />
              </div>
              <ConnectionHint host={host} />
              {host.active && host.url && (
                <div className="access-url">
                  {host.qr && (
                    <button
                      className="qr-trigger"
                      title={t('放大二维码', 'Enlarge QR code')}
                      aria-label={t('放大二维码', 'Enlarge QR code')}
                      onClick={() => enlarge(true)}
                    >
                      <img
                        className="address-qr"
                        alt={t('访问地址二维码', 'Address QR code')}
                        src={host.qr}
                      />
                    </button>
                  )}
                  <div className="address-data">
                    <span>{t('访问地址', 'Access URL')}</span>
                    <CopyAddress value={host.url} />
                  </div>
                </div>
              )}
              <p className="access-scope">
                <ShieldCheck size={14} />
                {!running && host.device && !host.identityChanged
                  ? t(
                      'Tailscale 已连接。开启后，同账号下获准访问的设备可浏览磁盘目录、选择或新建共享文件夹。',
                      'Tailscale is connected. When sharing is on, allowed devices on this account can browse drive folders and select or create shares.',
                    )
                  : t(
                      '仅同一 Tailscale 账号下获准访问的设备可浏览目录、选择或新建共享文件夹。',
                      'Only allowed devices on your Tailscale account can browse folders and select or create shares.',
                    )}
              </p>
            </div>
            {note && (
              <p role="alert" className="live-error">
                {note}
              </p>
            )}
            <div className="pref-heading">
              <h3>
                {t('共享文件夹', 'Shared folders')}
                <span>{host.shares.length}</span>
              </h3>
              <IconButton
                icon={Plus}
                size={18}
                label={t('添加共享文件夹', 'Add shared folder')}
                disabled={!!busy}
                aria-haspopup="menu"
                aria-expanded={!!adding}
                onClick={(e) =>
                  menu({
                    ...anchor(e),
                    items: [
                      {
                        icon: FolderPlus,
                        label: t('选择文件夹', 'Choose folder'),
                        run: () => {
                          paste(false)
                          void pick()
                        },
                      },
                      { icon: TextCursorInput, label: t('输入路径', 'Enter path'), run: () => paste(true) },
                    ],
                  })
                }
              />
            </div>
            <div className="pref-card shared-list">
              {manual && (
                <form
                  className="pref-line paste-path"
                  onSubmit={(e) => {
                    e.preventDefault()
                    add(path)
                  }}
                >
                  <input
                    autoFocus
                    placeholder={t('本机完整路径', 'Local folder path')}
                    aria-label={t('文件夹路径', 'Folder path')}
                    value={path}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        paste(false)
                        type('')
                      }
                    }}
                    onChange={(e) => type(e.target.value)}
                  />
                  <IconButton
                    icon={Check}
                    size={16}
                    label={t('添加', 'Add')}
                    disabled={!!busy || !path.trim()}
                    type="submit"
                  />
                  <IconButton
                    icon={X}
                    size={16}
                    label={t('取消输入', 'Cancel entry')}
                    onClick={() => {
                      paste(false)
                      type('')
                    }}
                  />
                </form>
              )}
              {host.shares.map((f) => (
                <div className="pref-line folder-pref" key={f.id}>
                  <FolderArt />
                  <span className="two-lines">
                    <strong title={f.name}>{f.name}</strong>
                    <small title={f.path} dir="rtl">
                      <bdi dir="ltr">{f.available ? f.path : t('文件夹不可用', 'Folder unavailable')}</bdi>
                    </small>
                  </span>
                  <div className={'share-permission ' + (f.edit ? 'edit' : f.upload ? 'upload' : 'read')}>
                    <SettingSelect
                      label={t('权限', 'Access') + ' · ' + f.name}
                      value={f.edit ? 'edit' : f.upload ? 'upload' : 'read'}
                      disabled={!!busy}
                      choices={[
                        ['read', t('只读', 'Read only')],
                        ['upload', t('可上传', 'Upload')],
                        ['edit', t('读写', 'Read/write')],
                      ]}
                      change={(role) => permission(f, role)}
                    />
                    {f.edit ? <Pencil size={13} /> : f.upload ? <Upload size={13} /> : <Eye size={14} />}
                  </div>
                  <IconButton
                    className="remove-share"
                    icon={Unlink2}
                    label={t('解除共享', 'Stop sharing') + ' · ' + f.name}
                    size={17}
                    disabled={!!busy}
                    onClick={() => unshare(f.id)}
                  />
                </div>
              ))}
              {!host.shares.length && !manual && (
                <button className="pref-line text-btn" disabled={!!busy} onClick={pick}>
                  <FolderPlus size={20} />
                  {t('选择文件夹', 'Choose folder')}
                </button>
              )}
            </div>
          </div>
          {adding && <Popup menu={adding} close={closeAdd} />}
        </Modal>
      )}
      {visible && zoom && host.active && host.qr && host.url && (
        <Modal
          title={status.device.alias || status.device.name}
          className="large-qr"
          close={() => enlarge(false)}
        >
          <div className="sheet-body">
            <img src={host.qr} alt={t('访问地址二维码', 'Address QR code')} />
            <CopyAddress value={host.url} />
          </div>
        </Modal>
      )}
      {prompt && <Confirm prompt={prompt} close={() => ask(undefined)} />}
    </>
  )
  return { desk, panel, ended, reload, error: '' }
}
