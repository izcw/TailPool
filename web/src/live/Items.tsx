import { useEffect, useRef, useState } from 'react'
import {
  Eye,
  FolderOpen,
  Share,
  Send,
  Star,
  StarOff,
  Pencil,
  Trash2,
  CircleArrowDown,
  Ellipsis,
  Settings2,
  Unlink2,
} from 'lucide-react'
import { Confirm, useT, Modal } from '../controls'
import type { MenuAction, PopupState, Anchor } from '../controls'
import type { ItemActions } from '../Views'
import type { Badge, FileItem } from '../model'
import { isMotionStill, isLivePackage, isText } from '../model'
import type { DriveShare, RemoteEntry, Status } from './api'
import { ApiError, request, params, saveText, message } from './api'
import { ShareLink } from '../ShareLink'
import type { Desk } from './Panel'
import { Viewer } from '../Viewer'

export type LiveItem = FileItem & { root: string; rootName: string; parts: string[] }
type MoveTarget = Pick<LiveItem, 'root' | 'parts' | 'name'>

export function canRelocate(shares: DriveShare[], items: LiveItem[], target?: MoveTarget) {
  const writable = (id: string) =>
    shares.some((s) => s.id === id && s.available !== false && s.edit && s.upload)
  if (!items.length || (target && !writable(target.root))) return false
  return items.every((i) => {
    if (!i.parts.length || !writable(i.root)) return false
    if (!target || target.root !== i.root) return true
    const path = target.parts.join('/')
    const source = i.parts.join('/')
    return i.parts.slice(0, -1).join('/') !== path && source !== path && !path.startsWith(source + '/')
  })
}

// Search and favorites may contain both a folder and one of its children.
function outermost(items: LiveItem[]) {
  const ids = new Set(items.map((i) => i.id))
  return items.filter((i) => !i.parts.some((_, n) => ids.has(i.root + '/' + i.parts.slice(0, n).join('/'))))
}

export function folderUrl(id: string, parts: string[] = []) {
  return ['files', id, ...parts.map(encodeURIComponent)].join('/')
}
function badge(name: string): Badge | undefined {
  for (const [pattern, key] of [
    [/相册|照片|图片|摄影|photos?|pictures?|images?/i, 'photos'],
    [/电影|视频|影片|videos?|movies?|films?/i, 'film'],
    [/应用|安装|程序|软件|apps?|software/i, 'apps'],
    [/下载|收件|downloads?/i, 'download'],
    [/文档|工作|资料|文稿|项目|docs?|documents?|work/i, 'docs'],
    [/音乐|歌曲|music/i, 'music'],
    [/备份|归档|archive|backup/i, 'archive'],
  ] as const)
    if (pattern.test(name)) return key
}
export function liveItem(base: string, s: DriveShare, e?: RemoteEntry, parent: string[] = []): LiveItem {
  const parts = e ? [...parent, e.name] : []
  const folder = e?.folder ?? true
  const path = parts.join('/')
  return {
    id: s.id + '/' + path,
    name: e?.name || s.name,
    changed: e?.changed ?? s.changed,
    folder,
    badge: e ? undefined : badge(s.name),
    size: folder ? undefined : e!.size,
    live: e?.live,
    motionURL:
      e && !folder && (isMotionStill(e.name) || isLivePackage(e.name))
        ? base + 'motion?' + params(s.id, path, { v: String(e.changed) })
        : undefined,
    remote: folder
      ? undefined
      : base + 'file?' + params(s.id, path, { v: String(e!.changed), size: String(e!.size) }),
    parts,
    parent: folderUrl(s.id, parent),
    locationName: parent.at(-1) || s.name,
    root: s.id,
    rootName: s.name,
    readOnly: !s.upload,
    access: s.edit ? 'edit' : s.upload ? 'upload' : 'read',
    folderInfo: folder
      ? base + 'metadata?' + params(s.id, path, { folder: '1', v: String(e?.changed ?? s.changed) })
      : undefined,
  }
}
type Mark = {
  root: string
  parts: string[]
  folder: boolean
  size?: number
  changed: number
  favorite?: boolean
}
function readMarks(key: string): Mark[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(v)
      ? v
          .filter(
            (p) =>
              p &&
              p.favorite === true &&
              typeof p.root === 'string' &&
              Array.isArray(p.parts) &&
              p.parts.every((n: unknown) => typeof n === 'string'),
          )
          .map((m: Mark) => ({
            root: m.root,
            parts: m.parts,
            folder: m.folder,
            changed: m.changed,
            size: m.size,
            favorite: true,
          }))
      : []
  } catch {
    return []
  }
}
type Options = {
  base: string
  status: Status
  owner?: Desk
  url: string
  menu: (popup: PopupState) => void
  focus?: string
  go: (next: string) => void
  clipboardActions: (item: LiveItem) => MenuAction[]
  transfer: (items: LiveItem[]) => void
  download: (item: LiveItem) => void
  refresh: () => void
  toast: (msg: string) => void
}
export function useItems({
  base,
  status,
  owner,
  url,
  menu,
  focus,
  go,
  download,
  clipboardActions,
  transfer,
  refresh,
  toast,
}: Options) {
  const t = useT()
  const key = 'pf.marks.' + base
  const [marks, save] = useState<Mark[]>(() => readMarks(key))
  const [preview, show] = useState<LiveItem>()
  const [editor, edit] = useState<LiveItem>()
  const [trash, askRemove] = useState<LiveItem[]>()
  const [batch, showBatch] = useState<{ done: number; total: number }>()
  const moving = useRef<AbortController | undefined>(undefined)
  const deleting = useRef<AbortController | undefined>(undefined)
  useEffect(
    () => () => {
      moving.current?.abort()
      moving.current = undefined
      deleting.current?.abort()
      deleting.current = undefined
    },
    [],
  )
  const remove = (i: LiveItem) => askRemove([i])
  const mayRemove = (items: LiveItem[]) =>
    items.length > 0 &&
    items.every((i) => i.parts.length > 0 && find(i)?.edit && find(i)?.available !== false)
  const [link, copy] = useState<LiveItem>()
  const find = (i: Mark) => status.shares.find((s) => s.id === i.root)
  useEffect(() => {
    if (preview && !find(preview)) show(undefined)
    if (editor && !find(editor)?.edit) edit(undefined)
    if (trash && !mayRemove(trash)) askRemove(undefined)
    if (link && (!find(link) || !fileLink(link))) copy(undefined)
    save((prev) => (prev.every(find) ? prev : prev.filter(find)))
  }, [status])
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(marks))
    } catch {
      /* Session-only mode. */
    }
  }, [key, marks])
  const index = new Map(marks.map((m) => [m.root + '/' + m.parts.join('/'), m]))
  function decorate(i: LiveItem) {
    const m = index.get(i.id)
    return { ...i, favorite: m?.favorite }
  }
  const favorites = marks
    .filter((m) => m.favorite && find(m))
    .map((m) => {
      const file = m.parts.length
        ? { name: m.parts.at(-1)!, folder: m.folder, size: m.size || 0, changed: m.changed }
        : undefined
      return decorate(liveItem(base, find(m)!, file, m.parts.slice(0, -1)))
    })
  function markFor(i: LiveItem): Mark {
    return {
      root: i.root,
      parts: i.parts,
      folder: i.folder,
      changed: i.changed,
      size: i.size,
      favorite: true,
    }
  }
  function toggle(i: LiveItem) {
    save(i.favorite ? marks.filter((m) => m !== index.get(i.id)) : [markFor(i), ...marks].slice(0, 500))
  }
  function favoriteMany(items: LiveItem[]) {
    const add = !items.every((i) => i.favorite)
    const replaced = new Set(items.map((i) => index.get(i.id)))
    const updated = [...(add ? items.map(markFor) : []), ...marks.filter((m) => !replaced.has(m))]
    if (updated.length > 500) {
      toast(t('最多可收藏 500 项', 'Up to 500 favorites'))
      return false
    }
    save(updated)
    toast(add ? t('已收藏', 'Added to favorites') : t('已取消收藏', 'Removed from favorites'))
    return true
  }
  function open(i: LiveItem) {
    if (find(i)?.available === false) {
      toast(t('这个文件夹暂不可用', 'Folder unavailable'))
      return
    }
    if (i.folder) go(folderUrl(i.root, i.parts))
    else show(i)
  }
  function fileLink(i: LiveItem) {
    if (!url || (owner && !owner.state.shares.find((s) => s.id === i.root)?.shared)) return ''
    return (
      url +
      '#/' +
      (i.folder
        ? folderUrl(i.root, i.parts)
        : folderUrl(i.root, i.parts.slice(0, -1)) + '?open=' + encodeURIComponent(i.name))
    )
  }
  function share(i: LiveItem) {
    if (!fileLink(i)) {
      owner?.configure()
      return
    }
    copy(i)
  }
  async function discard(items: LiveItem[]) {
    if (deleting.current || !mayRemove(items)) return
    const ctrl = (deleting.current = new AbortController())
    const top = outermost(items)
    const deleted = new Set<string>()
    if (top.length > 1) showBatch({ done: 0, total: top.length })
    let failure = ''
    try {
      for (const i of top) {
        await request(
          base +
            'trash?' +
            params(i.root, i.parts.join('/'), { folder: i.folder ? '1' : '0', changed: String(i.changed) }),
          {},
          ctrl.signal,
        )
        deleted.add(i.id)
        if (top.length > 1) showBatch({ done: deleted.size, total: top.length })
      }
    } catch (e) {
      failure = ctrl.signal.aborted ? t('已取消', 'Cancelled') : message(e)
    } finally {
      if (deleting.current === ctrl) {
        deleting.current = undefined
        showBatch(undefined)
        if (deleted.size) {
          save((prev) =>
            prev.filter(
              (m) => !m.parts.some((_, j) => deleted.has(m.root + '/' + m.parts.slice(0, j + 1).join('/'))),
            ),
          )
          show(undefined)
        }
        refresh()
        const count = top.length > 1 ? deleted.size + ' / ' + top.length + ' · ' : ''
        toast(count + (failure || t('已移入 PF-TRASH', 'Moved to PF-TRASH')))
      }
    }
  }
  async function move(selection: LiveItem[], target: MoveTarget) {
    if (moving.current || deleting.current)
      return toast(t('请等待当前操作完成', 'Wait for the current operation to finish'))
    const items = outermost(selection)
    if (!canRelocate(status.shares, items, target)) return toast(t('无法移到此位置', 'Cannot move here'))
    const ctrl = (moving.current = new AbortController())
    let count = 0
    let failure = ''
    try {
      for (const i of items) {
        if (ctrl.signal.aborted) break
        try {
          const action =
            i.root === target.root
              ? 'move?' + params(i.root, '')
              : 'move-between?' + params(i.root, '', { to: target.root })
          await request(
            base + action,
            {
              path: i.parts.join('/'),
              destination: target.parts.join('/'),
              folder: i.folder,
              changed: i.changed,
            },
            ctrl.signal,
          )
          count++
          save((prev) =>
            prev.map((m) =>
              m.root === i.root && i.parts.every((p, j) => m.parts[j] === p)
                ? {
                    ...m,
                    root: target.root,
                    parts: [...target.parts, i.name, ...m.parts.slice(i.parts.length)],
                  }
                : m,
            ),
          )
          if (items.length > 1 && count < items.length)
            toast(t('正在移动', 'Moving') + ' ' + count + ' / ' + items.length)
        } catch (error) {
          failure = message(error)
          if (!(error instanceof ApiError && error.status === 409)) break
        }
      }
    } finally {
      if (moving.current === ctrl) {
        moving.current = undefined
        refresh()
        const prefix = items.length > 1 ? count + ' / ' + items.length + ' · ' : ''
        toast(prefix + (failure || t('已移动到「' + target.name + '」', 'Moved to ' + target.name)))
      }
    }
  }
  function actionsFor(i: LiveItem, floating: boolean) {
    const items: MenuAction[] = [
      {
        icon: i.folder ? FolderOpen : Eye,
        label: i.folder ? t('打开', 'Open') : t('预览', 'Preview'),
        run: () => open(i),
      },
    ]
    const access = find(i)
    const mayChange = !!access?.edit && i.parts.length > 0
    items.push(
      {
        icon: CircleArrowDown,
        label: i.folder ? t('下载 ZIP', 'Download ZIP') : t('下载', 'Download'),
        run: () => download(i),
      },
      ...clipboardActions(i),
      {
        icon: i.favorite ? StarOff : Star,
        label: i.favorite ? t('取消收藏', 'Remove favorite') : t('收藏', 'Favorite'),
        run: () => toggle(i),
      },
    )
    if (fileLink(i)) items.push({ icon: Share, label: t('分享', 'Share'), run: () => void share(i) })
    if (!i.folder) items.push({ icon: Send, label: t('传输', 'Transfer'), run: () => transfer([i]) })
    if (mayChange && isText(i)) items.push({ icon: Pencil, label: t('编辑', 'Edit'), run: () => edit(i) })
    if (owner && !i.parts.length)
      items.push(
        { icon: Settings2, label: t('共享设置', 'Sharing'), group: true, run: owner.configure },
        {
          icon: Unlink2,
          label: t('解除共享', 'Stop sharing'),
          danger: true,
          run: () => owner.unshare(i.root),
        },
      )
    if (i.parts.length && (mayChange || !floating)) {
      if (!mayChange && owner)
        items.push({ icon: Settings2, label: t('共享设置', 'Sharing'), group: true, run: owner.configure })
      items.push({
        icon: Trash2,
        label: t('删除', 'Delete'),
        danger: mayChange,
        group: mayChange || !owner,
        disabled: !mayChange,
        hint: mayChange ? undefined : access?.upload ? t('仅可上传', 'Upload only') : t('只读', 'Read only'),
        run: () => {
          if (mayChange) remove(i)
        },
      })
    }
    return items
  }
  function display(i: FileItem, pt: Anchor, floating: boolean) {
    menu({ ...pt, items: actionsFor(i as LiveItem, floating), floating, focus: i.id })
  }
  const actions: ItemActions = {
    open: (i) => open(i as LiveItem),
    select: (i) => open(i as LiveItem),
    locate: go,
    focused: focus,
    menu: display,
    swipe(item, pt) {
      const i = item as LiveItem
      const choices: MenuAction[] = [
        { icon: Ellipsis, tone: 'more', label: t('更多', 'More'), run: () => display(i, pt, false) },
        {
          icon: i.favorite ? StarOff : Star,
          tone: 'favorite',
          label: i.favorite ? t('取消收藏', 'Unfavorite') : t('收藏', 'Favorite'),
          run: () => toggle(i),
        },
      ]
      if (i.parts.length && find(i)?.edit)
        choices.push({ icon: Trash2, tone: 'delete', label: t('删除', 'Delete'), run: () => remove(i) })
      else if (owner && !i.parts.length)
        choices.push({
          icon: Unlink2,
          tone: 'delete',
          label: t('解除', 'Unshare'),
          run: () => owner.unshare(i.root),
        })
      return choices
    },
  }
  const current = editor || preview
  const dialog = (visible: LiveItem[]) => (
    <>
      {current && (
        <Viewer
          item={current}
          visible={visible}
          navigate={open}
          editor={
            isText(current) && find(current)?.edit
              ? {
                  active: !!editor,
                  start: () => {
                    show(undefined)
                    edit(current)
                  },
                  save: async (content, etag) => {
                    const updated = await saveText(
                      base + 'edit?' + params(current.root, current.parts.join('/')),
                      etag,
                      content,
                    )
                    save((prev) =>
                      prev.map((mark) =>
                        mark.root + '/' + mark.parts.join('/') === current.id
                          ? { ...mark, ...updated }
                          : mark,
                      ),
                    )
                    edit(undefined)
                    refresh()
                    toast(t('已保存', 'Saved'))
                  },
                }
              : undefined
          }
          close={() => (editor ? edit(undefined) : show(undefined))}
          favorite={!!index.get(current.id)?.favorite}
          star={() => toggle(decorate(current))}
          download={() => download(current)}
        />
      )}
      {trash && (
        <Confirm
          close={() => askRemove(undefined)}
          prompt={{
            title:
              trash.length === 1
                ? t('删除项目', 'Delete item')
                : t('删除 ' + trash.length + ' 个项目', 'Delete ' + trash.length + ' items'),
            path:
              trash
                .slice(0, 3)
                .map((i) => i.name)
                .join('、') + (trash.length > 3 ? '…' : ''),
            detail: t(
              '将移入原目录的 PF-TRASH，可在共享电脑上找回。',
              'The item will be moved to PF-TRASH in its original folder. Restore it on the sharing computer.',
            ),
            accept: t('删除', 'Delete'),
            danger: true,
            run: () => void discard(trash),
          }}
        />
      )}
      {batch && (
        <Modal title={t('正在移入 PF-TRASH', 'Moving to PF-TRASH')} close={() => deleting.current?.abort()}>
          <div className="sheet-body">
            <div className="pref-line">
              <progress value={batch.done} max={batch.total} />
              {batch.done} / {batch.total}
            </div>
            <button className="sub-action" onClick={() => deleting.current?.abort()}>
              {t('停止', 'Stop')}
            </button>
          </div>
        </Modal>
      )}
      {link && fileLink(link) && (
        <ShareLink
          item={link}
          url={fileLink(link)}
          close={() => copy(undefined)}
          download={() => {
            copy(undefined)
            download(link)
          }}
        />
      )}
    </>
  )
  return {
    favorites,
    move,
    fileLink,
    share,
    mayRemove,
    askRemove,
    favoriteMany,
    toggle,
    actions,
    dialog,
    decorate,
    open,
    edit,
    close: () => show(undefined),
    viewing: !!current,
  }
}
