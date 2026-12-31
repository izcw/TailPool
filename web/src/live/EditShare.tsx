import { useState } from 'react'
import { Check, Eye, Pencil, Upload } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { Confirm, Modal, useT, type Prompt } from '../controls'
import { FolderArt } from '../Art'
import { validName } from '../model'
import { message, request, type DriveShare } from './api'

const levels = ['read', 'upload', 'edit'] as const

export function EditShare({
  base,
  folder,
  device,
  localPath,
  close,
  done,
}: {
  base: string
  folder: DriveShare
  device: string
  localPath?: string
  close: () => void
  done: () => void
}) {
  const t = useT()
  const previous = folder.edit ? 2 : folder.upload ? 1 : 0
  const [role, setRole] = useState(previous)
  const [input, type] = useState(folder.name)
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  const [prompt, ask] = useState<Prompt>()
  const name = input.trim()
  const changed = name !== folder.name
  const valid = !changed || (validName(name) && [...name].length <= 40)
  const canSave = !busy && !prompt && valid && (changed || role !== previous)
  const choices = [
    {
      label: t('只读', 'Read only'),
      icon: Eye,
      description: t('浏览、预览和下载', 'Browse, preview and download'),
    },
    {
      label: t('可上传', 'Upload'),
      icon: Upload,
      description: t('还可以新建和上传文件', 'Also create and upload files'),
    },
    {
      label: t('读写', 'Read/write'),
      icon: Pencil,
      description: t('还可以编辑、移动和删除文件', 'Also edit, move and delete files'),
    },
  ]
  async function save() {
    if (busy) return
    work(true)
    fail('')
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 15000)
    try {
      await request(
        base + 'edit-share?' + new URLSearchParams({ share: folder.id }),
        {
          name,
          role: levels[role],
          previousName: folder.name,
          previousRole: levels[previous],
        },
        ctrl.signal,
      )
      done()
    } catch (e) {
      fail(message(e))
    } finally {
      clearTimeout(timer)
      work(false)
    }
  }
  function submit() {
    if (!canSave) return
    if (role === previous) return void save()
    ask({
      title: t('更改共享权限', 'Change shared access'),
      path: folder.name + ' · ' + choices[previous].label + ' → ' + choices[role].label,
      detail:
        role < previous
          ? t(
              '将中断正在进行的写入。恢复更高权限需要在共享电脑上操作。',
              'Active writes will stop. Only the host computer can restore higher access.',
            )
          : role === 2
            ? t(
                '获准设备将能编辑、移动和删除该文件夹内的文件。',
                'Authorized devices will be able to edit, move and delete files in this folder.',
              )
            : t(
                '获准设备将能新建和上传文件，不能覆盖已有文件。',
                'Authorized devices will be able to add files without replacing existing ones.',
              ),
      accept: t('确认更改', 'Apply changes'),
      run: () => void save(),
    })
  }
  return (
    <Modal
      className="sharing-sheet edit-share"
      title={t('编辑共享文件夹', 'Edit shared folder')}
      close={() => {
        if (!busy && !prompt) close()
      }}
    >
      <form
        className="sheet-body sharing-content"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="edit-share-source">
          <FolderArt />
          <span className="two-lines">
            <strong>{folder.name}</strong>
            <small>
              {device}
              {localPath && ' · ' + localPath}
            </small>
          </span>
        </div>
        <div className="edit-share-field">
          <h3>{t('共享名称', 'Shared name')}</h3>
          <GlassInput
            size="lg"
            className="pf-field"
            aria-label={t('共享名称', 'Shared name')}
            disabled={busy}
            value={input}
            onValueChange={(value) => {
              type(value)
              fail('')
            }}
          />
          <p className="location-note">
            {t(
              '仅更改共享时显示的名称，原文件夹和链接保持不变。',
              'Changes the display name only. The folder and links stay the same.',
            )}
          </p>
        </div>
        <div role="group" aria-label={t('共享权限', 'Access')}>
          <h3>{t('共享权限', 'Access')}</h3>
          <div className="pref-card">
            {choices.map(({ icon: Icon, label, description }, i) => (
              <button
                type="button"
                key={i}
                aria-pressed={role === i}
                aria-label={label}
                disabled={busy || (!localPath && i > previous)}
                className="pref-line"
                onClick={() => {
                  setRole(i)
                  fail('')
                }}
              >
                <Icon size={17} />
                <span className="two-lines">
                  <strong>{label}</strong>
                  <small>{description}</small>
                </span>
                {role === i && <Check size={18} />}
              </button>
            ))}
          </div>
          {!localPath && previous < 2 && (
            <p className="location-note">
              {t('提升权限请在共享电脑上操作。', 'Use the host computer to increase access.')}
            </p>
          )}
        </div>
        {!valid && (
          <small className="live-error" role="alert">
            {t('请输入有效的共享名称，最多 40 个字符。', 'Enter a valid name of up to 40 characters.')}
          </small>
        )}
        {error && (
          <small className="live-error" role="alert">
            {error}
          </small>
        )}
        <GlassButton size="md" material="tinted" type="submit" disabled={!canSave}>
          {busy ? t('正在保存…', 'Saving…') : t('保存', 'Save')}
        </GlassButton>
      </form>
      {prompt && <Confirm prompt={prompt} close={() => ask(undefined)} />}
    </Modal>
  )
}
