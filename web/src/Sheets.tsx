import { PreviewShare } from './PreviewShare'
import { RefreshButton } from '@/GlassUI'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { Viewer } from './Viewer'
import { useEffect, useState } from 'react'
import {
  Check,
  ChevronRight,
  ChevronLeft,
  Plus,
  RefreshCw,
  Pencil,
  Download,
  Eye,
  Share,
  Trash2,
  Server,
  Folder,
  Copy,
} from 'lucide-react'
import { Modal, ClearTransfers, IconButton, useT } from './controls'
import { DeviceArt, FileArt, FolderArt } from './Art'
import {
  ancestors,
  deviceOf,
  canWrite,
  children,
  canRemove,
  fileSize,
  forget,
  occupied,
  remove,
  timeString,
  uid,
  validDestination,
  validName,
  relocate,
  isText,
} from './model'
import type { Device, FileItem, Library } from './model'
import { catalogue, deviceContents } from './fixtures'
import { content } from './storage'

export type Sheet =
  | { kind: 'add' }
  | { kind: 'reset' }
  | { kind: 'clearTransfers' }
  | { kind: 'renameDevice' | 'device'; device: Device }
  | { kind: 'forget'; device: Device }
  | { kind: 'newFolder' | 'newText'; parent: string }
  | { kind: 'rename' | 'preview' | 'edit' | 'info' | 'share'; item: FileItem }
  | { kind: 'delete'; items: FileItem[] }
  | { kind: 'copy' | 'move' | 'send'; items: FileItem[] }

type Props = {
  sheet: Sheet
  lib: Library
  close: () => void
  show: (s: Sheet) => void
  apply: (lib: Library, message?: string) => void
  favorite: (item: FileItem) => void
  download: (files: FileItem[]) => void
  reset: () => void
  go: (to: string) => void
}

function NameSheet({
  title,
  initial = '',
  submit,
  close,
  text,
  graphic,
  placeholder,
}: {
  title: string
  initial?: string
  submit: (s: string) => string | void
  close: () => void
  text?: boolean
  graphic?: React.ReactNode
  placeholder?: string
}) {
  const t = useT()
  const [value, set] = useState(initial)
  const [error, fail] = useState('')
  const save = () => {
    const v = value.trim()
    if (!validName(v)) return fail(t('请使用有效的名称', 'Enter a valid name'))
    const msg = submit(text && !v.includes('.') ? v + '.txt' : v)
    if (msg) fail(msg)
  }
  return (
    <Modal
      title={title}
      close={close}
      childrenTop={
        <IconButton
          label={t('保存', 'Save')}
          className="primary-round"
          icon={Check}
          onClick={save}
          disabled={!value.trim()}
        />
      }
    >
      <form
        className="name-form"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {graphic}
        <GlassInput
          className="pf-field"
          size="lg"
          clearable={false}
          aria-label={t('名称', 'Name')}
          data-initial={Math.max(0, initial.lastIndexOf('.'))}
          placeholder={placeholder || t('名称', 'Name')}
          value={value}
          maxLength={255}
          onValueChange={(next) => {
            set(next)
            fail('')
          }}
        />
        {error && <span className="error">{error}</span>}
      </form>
    </Modal>
  )
}

function AddSheet({ lib, close, apply }: Props) {
  const t = useT()
  const [address, setAddress] = useState('')
  const [name, setName] = useState('')
  const [error, fail] = useState('')
  const [scanning, scan] = useState(false)
  const detected = catalogue.filter((d) => d.online && !lib.devices.some((s) => s.address === d.address))
  function add(d: Device) {
    apply(
      { ...lib, devices: [...lib.devices, d], items: [...lib.items, ...(d.online ? deviceContents(d) : [])] },
      t('已添加设备', 'Device added'),
    )
  }
  function submit() {
    const host = address.trim().toLowerCase()
    if (!/^([a-z0-9][-a-z0-9]*\.)*[a-z0-9][-a-z0-9]*(:[0-9]{1,5})?$/i.test(host))
      return fail(t('请输入 IP 地址或主机名', 'Enter an IP address or hostname'))
    if (lib.devices.some((d) => d.address.toLowerCase() === host))
      return fail(t('此设备已存在', 'This device is already saved'))
    const known = catalogue.find((d) => d.address === host)
    add(
      known
        ? { ...known, name: name.trim() || known.name }
        : { id: uid(), name: name.trim() || host, address: host, online: false, machine: 'windows' },
    )
  }
  return (
    <Modal
      title={t('添加设备', 'Add device')}
      close={close}
      className="add-sheet"
      childrenTop={
        <RefreshButton
          label={t('刷新设备', 'Refresh devices')}
          refresh={async () => {
            scan(true)
            await new Promise((resolve) => setTimeout(resolve, 700))
            scan(false)
          }}
        />
      }
    >
      <div className="sheet-body">
        <div className="subheading">{t('发现设备', 'Discover devices')}</div>
        <div className="panel-list">
          {scanning ? (
            <div className="empty-line">{t('正在查找…', 'Looking for devices…')}</div>
          ) : detected.length ? (
            detected.map((d) => (
              <button key={d.id} onClick={() => add(d)} className="chooser">
                <DeviceArt machine={d.machine} />
                <span className="two-lines">
                  <strong>{d.name}</strong>
                  <small>{d.address}</small>
                </span>
                <Plus size={20} />
              </button>
            ))
          ) : (
            <div className="empty-line">{t('没有发现新设备', 'No new devices')}</div>
          )}
        </div>
        <div className="subheading">{t('手动添加', 'Add manually')}</div>
        <form
          className="connection-form"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <GlassInput
            className="pf-field"
            size="lg"
            clearable={false}
            type="text"
            inputMode="url"
            aria-label={t('设备地址', 'Device address')}
            placeholder={t('Tailscale IP 或主机名', 'Tailscale IP or hostname')}
            autoCapitalize="off"
            spellCheck={false}
            value={address}
            onValueChange={(next) => {
              setAddress(next)
              fail('')
            }}
          />
          <GlassInput
            className="pf-field"
            size="lg"
            clearable={false}
            aria-label={t('设备名称', 'Device name')}
            maxLength={60}
            placeholder={t('名称（可选）', 'Name (optional)')}
            value={name}
            onValueChange={(next) => setName(next)}
          />
          {error && <span className="error">{error}</span>}
          <p className="footnote">
            {t(
              '预览版使用示例设备，手动添加的地址只保存在此浏览器。',
              'Preview devices are examples. Addresses are saved only in this browser.',
            )}
          </p>
          <GlassButton type="submit" disabled={!address.trim()}>
            {t('添加', 'Add')}
          </GlassButton>
        </form>
      </div>
    </Modal>
  )
}

function MoveSheet({
  lib,
  sheet,
  close,
  apply,
}: Props & { sheet: { kind: 'move' | 'copy' | 'send'; items: FileItem[] } }) {
  const t = useT()
  const { items, kind } = sheet
  const [parent, set] = useState('')
  const path = ancestors(lib, parent)
  const destinations = parent
    ? children(lib, parent).filter((i) => i.folder && !items.some((f) => f.id === i.id))
    : lib.devices.filter(
        (i) => i.online && (kind !== 'send' || items.every((f) => deviceOf(lib, f.id)?.id !== i.id)),
      )
  const enabled = validDestination(lib, items, parent, kind)
  return (
    <Modal
      title={
        kind === 'send'
          ? t('传输', 'Transfer')
          : kind === 'move'
            ? t('移动到', 'Move to')
            : t('拷贝到', 'Copy to')
      }
      close={close}
      className="move-sheet"
    >
      <div className="sheet-body">
        <div className="target-path">
          {parent ? (
            <button onClick={() => set(path.at(-2)?.id || '')}>
              <ChevronLeft size={18} />
              {path.at(-1)?.name}
            </button>
          ) : (
            t('我的设备', 'My devices')
          )}
        </div>
        <div className="panel-list destination-list">
          {destinations.map((i) => (
            <button
              type="button"
              key={i.id}
              className="chooser"
              disabled={!canWrite(lib, i.id)}
              onClick={() => set(i.id)}
            >
              {'machine' in i ? <DeviceArt machine={i.machine} /> : <FileArt item={i} />}
              <span className="truncate">{i.name}</span>
              {canWrite(lib, i.id) ? <ChevronRight size={16} /> : <Eye size={16} />}
            </button>
          ))}
          {!destinations.length && <div className="empty-line">{t('没有子文件夹', 'No subfolders')}</div>}
        </div>
        {enabled && items.some((i) => occupied(lib, parent, i.name)) && (
          <p className="footnote">
            {t('同名项目会自动保留两份。', 'Items with duplicate names will be kept separately.')}
          </p>
        )}
        {kind === 'send' && parent && items.some((i) => occupied(lib, parent, i.name)) && (
          <p className="footnote">{t('目标位置已有同名文件', 'A file with this name exists here')}</p>
        )}
        <GlassButton
          className="move-submit"
          disabled={!enabled}
          onClick={() =>
            apply(
              relocate(lib, items, parent, kind),
              kind === 'send'
                ? t('已传输', 'Sent')
                : kind === 'move'
                  ? t('已移动', 'Moved')
                  : t('已拷贝', 'Copied'),
            )
          }
        >
          {kind === 'send'
            ? t('传输到这里', 'Send here')
            : kind === 'move'
              ? t('移动到这里', 'Move here')
              : t('拷贝到这里', 'Copy here')}
        </GlassButton>
      </div>
    </Modal>
  )
}

function ShareSheet({ item, lib, close, apply, download }: Props & { item: FileItem }) {
  const t = useT()
  const [file, setFile] = useState<File>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    content(item)
      .then((blob) => setFile(new File([blob], item.name, { type: blob.type })))
      .catch(() => fail(true))
  }, [item])
  const canShare = !!file && !!navigator.canShare?.({ files: [file] })
  const textSupported = isText(item) && !!navigator.clipboard
  return (
    <Modal title={t('分享', 'Share')} close={close}>
      <div className="sheet-body info-body">
        <FileArt item={item} />
        <h3>{item.name}</h3>
        {failed ? <p className="error">{t('无法分享文件', 'Unable to share this file')}</p> : null}
        {file && !canShare && !failed && (
          <p className="footnote">
            {t(
              '当前浏览器不支持直接分享此文件，可下载后发送。',
              'This browser cannot share the file directly. Download it to send a copy.',
            )}
          </p>
        )}
        {canShare && (
          <button
            className="primary-action"
            onClick={() =>
              navigator
                .share({ files: [file] })
                .then(close)
                .catch((err) => {
                  if (err.name !== 'AbortError') fail(true)
                })
            }
          >
            <Share size={17} />
            {t('分享文件', 'Share file')}
          </button>
        )}
        {textSupported && file && (
          <button
            className="sub-action"
            onClick={() =>
              file
                .text()
                .then((v) => navigator.clipboard.writeText(v))
                .then(() => apply(lib, t('已复制文本', 'Copied text')))
                .catch(() => fail(true))
            }
          >
            <Copy size={17} />
            {t('复制文本', 'Copy text')}
          </button>
        )}
        <button
          className="sub-action"
          onClick={() => {
            download([item])
            close()
          }}
        >
          <Download size={17} />
          {t('下载副本', 'Download a copy')}
        </button>
      </div>
    </Modal>
  )
}

export function Sheets(props: Props) {
  const { lib, sheet: s, close, apply, show, reset, go } = props
  const t = useT()
  const exists = t('已存在同名项目', 'This name is already in use')
  switch (s.kind) {
    case 'add':
      return <AddSheet {...props} />
    case 'device': {
      const d = s.device
      return (
        <Modal title={t('设备信息', 'Device details')} close={close}>
          <div className="sheet-body info-body">
            <DeviceArt machine={d.machine} />
            <h3>{d.name}</h3>
            <span className="meta">
              <i className={d.online ? 'status on' : 'status'} />
              {d.online ? t('在线', 'Online') : t('设备离线', 'Offline')}
            </span>
            <dl>
              <dt>IP / DNS</dt>
              <dd>{d.address}</dd>
              <dt>{t('共享文件夹', 'Shared folders')}</dt>
              <dd>{d.online ? children(lib, d.id).filter((f) => f.folder).length : '—'}</dd>
            </dl>
            {d.online && (
              <button
                className="primary-action"
                onClick={() => {
                  close()
                  go('files/' + d.id)
                }}
              >
                {t('浏览文件', 'Browse files')}
              </button>
            )}
            <button className="sub-action" onClick={() => show({ kind: 'renameDevice', device: d })}>
              <Pencil size={16} />
              {t('编辑名称', 'Edit name')}
            </button>
            <button className="sub-action red" onClick={() => show({ kind: 'forget', device: d })}>
              <Trash2 size={16} />
              {t('移除设备', 'Remove device')}
            </button>
          </div>
        </Modal>
      )
    }
    case 'renameDevice':
      return (
        <NameSheet
          title={t('编辑名称', 'Edit name')}
          initial={s.device.name}
          graphic={<DeviceArt machine={s.device.machine} />}
          close={close}
          submit={(name) =>
            apply(
              { ...lib, devices: lib.devices.map((d) => (d.id === s.device.id ? { ...d, name } : d)) },
              t('名称已更新', 'Name updated'),
            )
          }
        />
      )
    case 'newFolder':
    case 'newText': {
      const folder = s.kind === 'newFolder'
      const device = folder && lib.devices.find((d) => d.id === s.parent)
      if (device) return <PreviewShare device={device} lib={lib} apply={apply} close={close} />
      const title = folder ? t('新建文件夹', 'New folder') : t('新建文件', 'New file')
      return (
        <NameSheet
          title={title}
          placeholder={folder ? t('文件夹名称', 'Folder name') : t('文件名称.txt', 'File name.txt')}
          close={close}
          text={!folder}
          graphic={folder ? <FolderArt /> : undefined}
          submit={(name) => {
            if (occupied(lib, s.parent, name)) return exists
            if (!canWrite(lib, s.parent)) return t('此处为只读', 'Read only')
            const item = {
              id: uid(),
              parent: s.parent,
              name,
              folder,
              changed: Date.now(),
              ...(folder ? {} : { size: 0 }),
            }
            const created = folder
              ? item
              : isText(item)
                ? { ...item, text: '' }
                : { ...item, blob: new Blob([]) }
            apply(
              { ...lib, items: [created, ...lib.items] },
              folder ? t('已新建文件夹', 'Folder created') : undefined,
            )
            if (isText(created)) show({ kind: 'edit', item: created })
          }}
        />
      )
    }
    case 'rename':
      return (
        <NameSheet
          title={t('重命名', 'Rename')}
          initial={s.item.name}
          close={close}
          graphic={<FileArt item={s.item} />}
          submit={(name) => {
            if (!canWrite(lib, s.item.id)) return t('此处为只读', 'Read only')
            if (occupied(lib, s.item.parent, name, s.item.id)) return exists
            apply(
              { ...lib, items: lib.items.map((f) => (f.id === s.item.id ? { ...f, name } : f)) },
              t('已重命名', 'Renamed'),
            )
          }}
        />
      )
    case 'info':
      return (
        <Modal title={t('详细信息', 'Details')} close={close}>
          <div className="sheet-body info-body">
            <FileArt item={s.item} />
            <h3>{s.item.name}</h3>
            <dl>
              <dt>{t('位置', 'Location')}</dt>
              <dd>
                {ancestors(lib, s.item.parent)
                  .map((p) => p.name)
                  .join(' / ')}
              </dd>
              <dt>{t('修改时间', 'Modified')}</dt>
              <dd>{timeString(s.item.changed)}</dd>
              <dt>{s.item.folder ? t('项目', 'Items') : t('大小', 'Size')}</dt>
              <dd>{s.item.folder ? children(lib, s.item.id).length : fileSize(s.item.size)}</dd>
              <dt>{t('权限', 'Access')}</dt>
              <dd>{canWrite(lib, s.item.id) ? t('可读写', 'Read & write') : t('只读', 'Read only')}</dd>
            </dl>
            <button
              className="sub-action"
              onClick={() => {
                close()
                go('files/' + s.item.parent)
              }}
            >
              <Folder size={18} />
              {t('显示所在位置', 'Show enclosing folder')}
            </button>
          </div>
        </Modal>
      )
    case 'edit':
    case 'preview': {
      const item = lib.items.find((i) => i.id === s.item.id) ?? s.item
      const visible = children(lib, item.parent)
      return (
        <Viewer
          item={item}
          visible={visible}
          close={close}
          download={() => props.download([item])}
          navigate={(next) => show({ kind: 'preview', item: next })}
          favorite={item.favorite}
          star={() => props.favorite(item)}
          editor={
            isText(item) && canWrite(lib, item.id)
              ? {
                  active: s.kind === 'edit',
                  start: () => show({ kind: 'edit', item }),
                  save: (text) => {
                    const updated = {
                      ...item,
                      text,
                      blob: undefined,
                      sample: undefined,
                      size: new Blob([text]).size,
                      changed: Date.now(),
                    }
                    apply(
                      { ...lib, items: lib.items.map((f) => (f.id === item.id ? updated : f)) },
                      t('已保存', 'Saved'),
                    )
                  },
                }
              : undefined
          }
          tools={
            <>
              <IconButton
                size={18}
                icon={Share}
                label={t('分享', 'Share')}
                onClick={() => show({ kind: 'share', item })}
              />
              {canRemove(lib, [item]) && (
                <IconButton
                  size={18}
                  icon={Trash2}
                  label={t('删除', 'Delete')}
                  onClick={() => show({ kind: 'delete', items: [item] })}
                />
              )}
            </>
          }
        />
      )
    }
    case 'share':
      return <ShareSheet {...props} item={s.item} />
    case 'send':
    case 'copy':
    case 'move':
      return <MoveSheet {...props} sheet={s} />
    case 'clearTransfers':
      return (
        <ClearTransfers
          close={close}
          count={lib.history.length}
          clear={() => apply({ ...lib, history: [] }, t('已清除记录', 'History cleared'))}
        />
      )
    case 'reset':
    case 'delete':
    case 'forget': {
      const label =
        s.kind === 'reset'
          ? t('还原示例', 'Reset demo')
          : s.kind === 'delete'
            ? t('删除', 'Delete')
            : t('移除', 'Remove')
      const subject =
        s.kind === 'reset'
          ? 'TailPool'
          : s.kind === 'forget'
            ? s.device.name
            : s.items.length === 1
              ? s.items[0].name
              : s.items.length + t(' 个项目', ' items')
      return (
        <Modal title={label} close={close} className="confirm-sheet">
          <div className="sheet-body">
            {s.kind === 'forget' ? (
              <Server size={30} />
            ) : s.kind === 'reset' ? (
              <RefreshCw size={30} />
            ) : (
              <Trash2 size={30} className="red" />
            )}
            <h3>{subject}</h3>
            <p>
              {s.kind === 'reset'
                ? t(
                    '清除当前浏览器中的更改、导入文件和设置，恢复初始示例。',
                    'Remove local changes, imports and settings. Restore the sample library.',
                  )
                : s.kind === 'forget'
                  ? t(
                      '仅移除此浏览器中的设备及其示例数据。',
                      'Remove this device and its preview data from this browser.',
                    )
                  : t(
                      '将从此浏览器删除所选内容，此操作无法撤销。',
                      'Delete these items from this browser? This cannot be undone.',
                    )}
            </p>
            <div className="confirm-actions">
              <button className="sub-action" onClick={close}>
                {t('取消', 'Cancel')}
              </button>
              <button
                className="primary-action destructive"
                onClick={() => {
                  if (s.kind === 'reset') return reset()
                  if (s.kind === 'forget') {
                    apply(forget(lib, s.device.id), t('已移除', 'Removed'))
                    go('devices')
                  }
                  if (s.kind === 'delete') apply(remove(lib, s.items), t('已删除', 'Deleted'))
                }}
              >
                {label}
              </button>
            </div>
          </div>
        </Modal>
      )
    }
  }
}
