import { useCallback, useRef, useState } from 'react'
import { FolderOpen, HardDrive } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { FolderPicker, type Position, type Contents } from './live/NewShare'
import { Modal, useT } from './controls'
import { occupied, validName, uid, canWrite, type Library, type Device, type FileItem } from './model'

// The self-contained preview never connects to a computer. An existing
// directory is a local snapshot, not a persistent grant to a filesystem path.
export function PreviewShare({
  device,
  lib,
  close,
  apply,
}: {
  device: Device
  lib: Library
  close: () => void
  apply: (lib: Library, message?: string) => void
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [files, setFiles] = useState<File[]>()
  const [error, fail] = useState('')
  const read = useCallback(
    async (at?: Position): Promise<Contents> => {
      const windows = device.machine === 'windows'
      if (!at)
        return {
          locations: windows
            ? [
                { id: 'c', name: 'C:' },
                { id: 'd', name: 'D:' },
              ]
            : [
                { id: 'home', name: t('个人目录', 'Home') },
                { id: 'data', name: 'Data' },
              ],
        }
      const work = t('工作文档', 'Documents')
      const projects = t('年度项目', 'Projects')
      const folders = !at.path
        ? at.storage.id === 'c' || at.storage.id === 'home'
          ? [t('桌面', 'Desktop'), t('收件箱', 'Inbox')]
          : [work, t('照片备份', 'Photo backup')]
        : at.path === work
          ? [projects, t('历史版本', 'Archive')]
          : []
      return { folders, canShare: !!at.path }
    },
    [device.machine, t],
  )
  function save(name: string, existing: boolean) {
    if (!canWrite(lib, device.id)) return t('设备不可用', 'Device unavailable')
    const value = name.trim()
    if (!validName(value)) return t('请使用有效的名称', 'Enter a valid name')
    if (occupied(lib, device.id, value)) return t('已有同名文件夹', 'A folder with this name already exists')
    const folder: FileItem = {
      id: uid(),
      parent: device.id,
      folder: true,
      name: value,
      changed: Date.now(),
      readOnly: existing,
    }
    const items = [folder]
    const dirs = new Map<string, string>()
    for (const file of files || []) {
      const relative = file.webkitRelativePath.split('/').slice(1)
      if (!relative.length || relative.some((part) => !validName(part)))
        return t('文件夹中含无效名称', 'An item has an invalid name')
      let parent = folder.id
      for (const name of relative.slice(0, -1)) {
        const key = parent + '/' + name
        if (!dirs.has(key)) {
          const id = uid()
          dirs.set(key, id)
          items.push({ id, parent, name, folder: true, changed: file.lastModified })
        }
        parent = dirs.get(key)!
      }
      items.push({
        id: uid(),
        parent,
        name: file.name,
        folder: false,
        changed: file.lastModified,
        size: file.size,
        blob: file,
      })
    }
    apply({ ...lib, items: [...items, ...lib.items] }, t('已添加共享文件夹', 'Shared folder added'))
  }
  if (!files)
    return (
      <FolderPicker
        host={device.name}
        read={read}
        close={close}
        commit={async (at, _, newName) => save(newName ?? at.path.split('/').at(-1)!, !newName)}
      >
        <p className="location-note">
          {t('示例磁盘，所有更改仅保存在此浏览器。', 'Example drives. Changes stay in this browser.')}
        </p>
        <div className="preview-location">
          <GlassButton size="md" type="button" icon={<FolderOpen />} onClick={() => input.current?.click()}>
            {t('选择本机文件夹', 'Import a local folder')}
          </GlassButton>
        </div>
        <input
          hidden
          type="file"
          multiple
          ref={input}
          {...{ webkitdirectory: '' }}
          onChange={(e) => {
            const list = Array.from(e.currentTarget.files || [])
            e.currentTarget.value = ''
            if (!list.length) return
            setFiles(list)
            setName(list[0].webkitRelativePath.split('/')[0])
            fail('')
          }}
        />
      </FolderPicker>
    )
  return (
    <Modal title={t('新建共享文件夹', 'New shared folder')} close={close}>
      <form
        className="sheet-body preview-share"
        onSubmit={(e) => {
          e.preventDefault()
          fail(save(name, true) || '')
        }}
      >
        <p className="subheading">
          <HardDrive size={18} />
          {t('选择本机文件夹', 'Import a local folder')} · {device.name}
        </p>
        <GlassInput
          autoFocus
          className="pf-field"
          aria-label={t('文件夹名称', 'Folder name')}
          placeholder={t('文件夹名称', 'Folder name')}
          clearable={false}
          size="lg"
          value={name}
          onValueChange={(value) => {
            setName(value)
            fail('')
          }}
        />
        <p className="footnote">
          {t('只读 · ' + files.length + ' 个文件', 'Read-only · ' + files.length + ' files')}
        </p>
        <GlassButton type="submit" size="md" disabled={!name.trim()}>
          {t('共享此文件夹', 'Share this folder')}
        </GlassButton>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <p className="footnote">
          {t('离线预览仅在本机浏览器中保存副本。', 'Offline preview stores copies in this browser only.')}
        </p>
      </form>
    </Modal>
  )
}
