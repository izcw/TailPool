import { type ReactNode, useCallback, useEffect, useState } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  HardDrive,
  TextCursorInput,
} from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { RefreshButton } from '@/GlassUI'
import { IconButton, Modal, useT } from '../controls'
import { FolderArt } from '../Art'
import { validName } from '../model'
import { request, message, type DriveShare } from './api'

type Location = { id: string; name: string }
export type Position = { storage: Location; path: string; local?: string }
export type Contents = { locations?: Location[]; folders?: string[]; version?: string; canShare?: boolean }
const browse = async () => (await request<{ path: string }>('/api/manage/browse', {})).path

function LocalPath({ select, label }: { select: (path: string) => void; label: string }) {
  const t = useT()
  const [manual, type] = useState(false)
  const [path, setPath] = useState('')
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  async function pick() {
    work(true)
    fail('')
    try {
      const path = await browse()
      if (path) select(path)
    } catch (e) {
      type(true)
      fail(message(e))
    } finally {
      work(false)
    }
  }
  return (
    <>
      <div className="pref-card local-path">
        <button type="button" className="pref-line text-btn" disabled={busy} onClick={pick}>
          <FolderOpen size={19} />
          {label}
        </button>
        <button
          type="button"
          className="pref-line text-btn"
          disabled={busy}
          onClick={() => type(!manual)}
          aria-expanded={manual}
        >
          <TextCursorInput size={19} />
          {t('输入路径', 'Enter path')}
        </button>
        {manual && (
          <form
            className="pref-line paste-path"
            onSubmit={(event) => {
              event.preventDefault()
              if (path.trim()) select(path.trim().replace(/^"(.*)"$/, '$1'))
            }}
          >
            <input
              autoFocus
              aria-label={t('存储路径', 'Storage path')}
              placeholder={t('本机完整路径', 'Local folder path')}
              value={path}
              onChange={(event) => setPath(event.target.value)}
            />
            <IconButton
              icon={ArrowRight}
              size={17}
              label={t('使用此路径', 'Use this path')}
              type="submit"
              disabled={busy || !path.trim()}
            />
          </form>
        )}
      </div>
      {error && (
        <p role="alert" className="live-error">
          {error}
        </p>
      )}
    </>
  )
}

export function NewShare({
  base,
  local,
  host,
  close,
  done,
}: {
  base: string
  local: boolean
  host: string
  close: () => void
  done: (share: DriveShare) => void
}) {
  const endpoint = base + 'share-folder'
  const read = useCallback(
    (at: Position | undefined, signal: AbortSignal) => {
      const suffix = at ? '?' + new URLSearchParams({ storage: at.storage.id, path: at.path }) : ''
      return request<Contents>(endpoint + suffix, undefined, signal)
    },
    [endpoint],
  )
  return (
    <FolderPicker
      host={host}
      local={local}
      close={close}
      read={read}
      commit={async (at, data, value, signal) => {
        const dest = at.local
          ? { local: at.local }
          : { storage: at.storage.id, path: at.path, version: data.version }
        done(await request<DriveShare>(endpoint, { ...dest, newFolder: value }, signal))
      }}
    />
  )
}

// The offline example injects an in-memory directory tree. Only the real
// service adapter above can issue a filesystem request.
export function FolderPicker({
  host,
  local,
  close,
  read,
  commit,
  children,
}: {
  host: string
  local?: boolean
  close: () => void
  children?: ReactNode
  read: (at: Position | undefined, signal: AbortSignal) => Promise<Contents>
  commit: (
    at: Position,
    data: Contents,
    value: string | undefined,
    signal: AbortSignal,
  ) => Promise<void | string>
}) {
  const t = useT()
  const [at, go] = useState<Position>()
  const [data, show] = useState<Contents>()
  const [tick, update] = useState(0)
  const [name, type] = useState<string>()
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  function visit(next?: Position) {
    type(undefined)
    fail('')
    show(undefined)
    go(next)
  }
  function back() {
    if (name !== undefined) {
      fail('')
      type(undefined)
    } else if (at?.path) visit({ ...at, path: at.path.split('/').slice(0, -1).join('/') })
    else visit()
  }
  useEffect(() => {
    if (at?.local) {
      show({})
      return
    }
    const ctrl = new AbortController()
    let disposed = false
    const timer = window.setTimeout(() => ctrl.abort(), 12000)
    read(at, ctrl.signal)
      .then(
        (result) => {
          if (!ctrl.signal.aborted) show(result)
        },
        (e) => {
          if (!disposed) fail(message(e))
        },
      )
      .finally(() => window.clearTimeout(timer))
    return () => {
      disposed = true
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [read, at, tick])
  const folder = at && (at.path.split('/').at(-1) || at.storage.name)
  const creating = name !== undefined
  const canSelect = !!at && (!!at.local || (!!at.path && data?.canShare !== false))
  async function save() {
    if (!at || busy || !data || (!creating && !canSelect)) return
    const value = name?.trim()
    if (creating && (!value || !validName(value) || value.startsWith('.'))) {
      fail(t('文件夹名称无效', 'Invalid folder name'))
      return
    }
    work(true)
    fail('')
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 20000)
    try {
      const issue = await commit(at, data, value, ctrl.signal)
      if (issue) fail(issue)
    } catch (e) {
      // A lost reply does not mean the host rolled back. Never retry a write automatically.
      fail(
        ctrl.signal.aborted
          ? t(
              '请求超时，请刷新共享文件夹列表确认结果。',
              'Request timed out. Refresh shared folders to check the result.',
            )
          : message(e),
      )
    } finally {
      window.clearTimeout(timer)
      work(false)
    }
  }
  const caption = !at
    ? host
    : /^[a-z]:$/i.test(at.storage.name)
      ? at.storage.name + '\\' + at.path.replaceAll('/', '\\')
      : [at.storage.name, at.path].filter(Boolean).join(' / ')
  return (
    <Modal
      title={t('新建共享文件夹', 'New shared folder')}
      className="sharing-sheet new-share"
      close={() => !busy && close()}
      childrenTop={
        !at?.local &&
        !creating && (
          <RefreshButton
            label={t('刷新', 'Refresh')}
            disabled={busy}
            refresh={() => {
              fail('')
              show(undefined)
              update((v) => v + 1)
            }}
          />
        )
      }
    >
      <div className="sheet-body sharing-content">
        <div className="storage-title">
          {at && (
            <IconButton icon={ChevronLeft} label={t('返回上一级', 'Back')} onClick={back} disabled={busy} />
          )}
          <span className="two-lines">
            <small>{at ? t('存储路径', 'Location') : t('选择磁盘', 'Choose a drive')}</small>
            <strong title={caption} dir="rtl">
              <bdi dir="ltr">{caption}</bdi>
            </strong>
          </span>
        </div>
        {!at && local && (
          <LocalPath
            label={t('在本机选择文件夹', 'Choose a local folder')}
            select={(path) => visit({ local: path, storage: { id: '', name: path }, path: '' })}
          />
        )}
        {!at && data?.locations && !data.locations.length && !local && (
          <div className="storage-empty">
            <HardDrive size={36} strokeWidth={1.4} />
            <strong>{t('暂无可用磁盘', 'No drives available')}</strong>
            <p>
              {t(
                '请检查「' + host + '」的磁盘连接和读取权限，然后刷新。',
                'Check drive access on ' + host + ', then refresh.',
              )}
            </p>
          </div>
        )}
        {!at && !!data?.locations?.length && (
          <div className="pref-card storage-children disk-list">
            {data.locations.map((storage) => (
              <button
                className="pref-line"
                key={storage.id}
                type="button"
                aria-label={storage.name}
                onClick={() => visit({ storage, path: '' })}
              >
                <span className="disk-icon">
                  <HardDrive size={21} strokeWidth={1.65} />
                </span>
                <span className="two-lines">
                  <strong>{storage.name}</strong>
                </span>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        )}
        {!at && children}
        {!data && !error && (
          <p className="location-note" role="status">
            {t('正在读取…', 'Loading…')}
          </p>
        )}
        {at && data && !creating && (
          <>
            <div className="pref-card">
              <button
                className="pref-line text-btn"
                onClick={() => {
                  fail('')
                  type('')
                }}
                disabled={busy}
              >
                <FolderPlus size={19} />
                {t('新建文件夹', 'New folder')}
              </button>
              {!!data.folders?.length && (
                <div className="storage-children" key={caption}>
                  {data.folders.map((child) => (
                    <button
                      className="pref-line"
                      key={child}
                      disabled={busy}
                      onClick={() => visit({ ...at, path: [at.path, child].filter(Boolean).join('/') })}
                    >
                      <FolderArt />
                      <span className="two-lines">
                        <strong>{child}</strong>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            {!canSelect && (
              <p className="location-note">
                {t('选择一个子文件夹，或在此新建。', 'Choose a folder or create one here.')}
              </p>
            )}
          </>
        )}
        {at && data && (creating || canSelect) && (
          <form
            className="share-confirm"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            {creating && (
              <GlassInput
                size="lg"
                className="pf-field"
                autoFocus
                clearable={false}
                disabled={busy}
                aria-label={t('文件夹名称', 'Folder name')}
                value={name}
                onValueChange={(value) => {
                  type(value)
                  fail('')
                }}
                placeholder={t('文件夹名称', 'Folder name')}
              />
            )}
            <p className="location-note">
              {creating
                ? t('新文件夹将以读写权限共享。', 'The new folder will be shared with read/write access.')
                : t('将以只读权限共享「' + folder + '」。', 'Share “' + folder + '” read-only.')}
            </p>
            <GlassButton size="md" type="submit" disabled={busy || (creating && !name.trim())}>
              {creating ? t('新建并共享', 'Create and share') : t('共享此文件夹', 'Share this folder')}
            </GlassButton>
          </form>
        )}
        {error && (
          <p role="alert" className="live-error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
