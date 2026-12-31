import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { createPortal } from 'react-dom'
import { ArrowLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { FileArt } from '../Art'
import { Viewer } from '../Viewer'
import { useT } from '../controls'
import { isMotionStill, isLivePackage, type FileItem } from '../model'
import { message, params, request, type Page, type RemoteEntry } from './api'

export type Entry = RemoteEntry & {
  device: string
  directory: string
  root: string
  share: string
  parent: string
  key: string
  revision: string
  at: number
  previous: boolean
}
export function originalPath(b: Entry, path = b.name) {
  const sep = b.directory.includes('\\') ? '\\' : '/'
  return [b.directory, b.parent, path].filter(Boolean).join('/').replaceAll('/', sep)
}
type Row = FileItem & { backup: Entry; path: string }
type Folder = { entry: Entry; path: string }

function query(b: Entry, path: string, extra: Record<string, string> = {}) {
  return params(b.root, path, {
    backup: b.key,
    backupRev: b.revision,
    backupName: b.name,
    parent: b.parent,
    ...extra,
  })
}
function preview(base: string, b: Entry, file: RemoteEntry, path: string): Row {
  const key = query(b, path, { v: String(file.changed), rev: file.revision || '', size: String(file.size) })
  return {
    ...file,
    id: 'trash/' + key,
    parent: b.parent,
    backup: b,
    path,
    readOnly: true,
    remote: file.folder ? undefined : base + 'file?' + key,
    motionURL:
      !file.folder && (isMotionStill(file.name) || isLivePackage(file.name))
        ? base + 'motion?' + key
        : undefined,
  }
}

export function TrashRows({
  base,
  entries,
  loadMore,
  restore,
}: {
  base: string
  entries: Entry[]
  loadMore: ReactNode
  restore: (entry: Entry) => void
}) {
  const [folder, enter] = useState<Folder>()
  const [current, view] = useState<Row>()
  function open(item: Row) {
    if (item.folder) enter({ entry: item.backup, path: item.path })
    else view(item)
  }
  function back() {
    if (!folder) return
    const i = folder.path.lastIndexOf('/')
    enter(i < 0 ? undefined : { ...folder, path: folder.path.slice(0, i) })
  }
  return (
    <FolderRows
      key={folder?.path || ''}
      {...{ base, entries, folder, back, open, loadMore, restore, current, view }}
    />
  )
}
function FolderRows({
  base,
  entries,
  folder,
  back,
  open,
  loadMore,
  restore,
  current,
  view,
}: {
  base: string
  entries: Entry[]
  loadMore: ReactNode
  folder?: Folder
  back: () => void
  open: (item: Row) => void
  restore: (entry: Entry) => void
  current?: Row
  view: (item?: Row) => void
}) {
  const t = useT()
  const [page, set] = useState<Page>()
  const [next, more] = useState({ offset: 0, snapshot: '' })
  const [error, fail] = useState('')
  useEffect(() => {
    if (!folder) return
    const c = new AbortController()
    request<Page>(
      base +
        'list?' +
        query(folder.entry, folder.path, { offset: String(next.offset), snapshot: next.snapshot }),
      undefined,
      c.signal,
    )
      .then((p) => {
        if (!c.signal.aborted)
          set((prev) => (p.start && prev ? { ...p, items: [...prev.items, ...p.items] } : p))
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(message(e))
      })
    return () => c.abort()
  }, [base, folder, next])
  const rows = useMemo(
    () =>
      folder
        ? (page?.items || []).map((file) => preview(base, folder.entry, file, folder.path + '/' + file.name))
        : entries.map((b) => preview(base, b, b, b.name)),
    [base, entries, folder, page],
  )
  return (
    <>
      {folder && (
        <GlassButton className="tp-up" onClick={back}>
          <ArrowLeft size={16} />
          <span className="truncate">{folder.path}</span>
        </GlassButton>
      )}
      {folder && !error && !rows.length && (
        <small>{page ? t('文件夹为空', 'Empty folder') : t('正在加载…', 'Loading…')}</small>
      )}
      {error && <small role="alert">{error}</small>}
      {rows.map((item) => {
        const b = item.backup
        // Older services only support restoration. Never use their live-file URL for a backup.
        const legacy = b.changed == null
        return (
          <div key={item.id} className="tp-row tp-trash">
            <button
              className="tp-open"
              onClick={() => (legacy ? restore(b) : open(item))}
              aria-label={item.name}
            >
              <span className="art-frame" data-preview-origin={item.id}>
                <FileArt item={legacy ? { ...item, remote: undefined, motionURL: undefined } : item} />
              </span>
              <span className="two-lines">
                <strong className="truncate">{item.name}</strong>
                <small>
                  {b.device} · {new Date(folder ? item.changed : b.at).toLocaleString()}
                </small>
                <bdi className="trash-path" title={originalPath(b, item.path)}>
                  {originalPath(b, item.path)}
                </bdi>
              </span>
              {item.folder && <ChevronRight size={16} />}
            </button>
            {!folder && (
              <GlassButton
                size="md"
                className="tp-restore"
                aria-label={t('恢复', 'Restore') + ' · ' + b.name}
                onClick={() => restore(b)}
              >
                <RotateCcw size={18} />
              </GlassButton>
            )}
          </div>
        )
      })}
      {!folder && loadMore}
      {page && page.offset < page.total && !error && (
        <GlassButton
          disabled={next.offset === page.offset}
          onClick={() => more({ offset: page.offset, snapshot: page.snapshot || '' })}
        >
          {t('加载更多', 'Load more')}
        </GlassButton>
      )}
      {current &&
        createPortal(
          <Viewer
            item={current}
            visible={rows}
            navigate={view}
            close={() => view()}
            download={() => {
              const a = document.createElement('a')
              a.href = current.remote + '&download=1'
              a.download = current.name
              a.click()
            }}
          />,
          document.body,
        )}
    </>
  )
}
