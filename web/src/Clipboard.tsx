import { useCallback, useEffect, useRef, useState, useMemo } from 'react'
import {
  Plus,
  ClipboardList,
  ClipboardPaste,
  Copy,
  Check,
  ChevronDown,
  Trash2,
  Share2,
  Download,
  Paperclip,
  ArrowUp,
  X,
  Link2,
  ArrowUpRight,
} from 'lucide-react'
import { FileArt } from './Art'
import { ShareLink } from './ShareLink'
import { Viewer } from './Viewer'
import { RefreshButton } from './GlassUI'
import { IconButton, useT, Modal, fitKeyboard } from './controls'
import { request, message, ApiError } from './live/api'
import { isImage, isLivePackage, isMotionStill, fileSize, uid } from './model'
import type { FileItem } from './model'
import { useCurrentClipboard, blank, pasted, asPng, maxClipFile } from './currentClipboard'
import type { Draft } from './currentClipboard'

type Clip = { id: string; text: string; at: number; name?: string; size?: number; file?: File }
type Board = { rev: string; items: Clip[] }
type Change =
  | { action: 'send'; text: string }
  | { action: 'remove'; id: string }
  | { action: 'clear'; rev: string }
  | { action: 'files'; files: File[]; text: string }
const lifetime = 60 * 60 * 1000
const empty: Board = { items: [], rev: '' }

// Only the standalone preview uses a page-local board.
const preview = new Map<string, Board>()
function sample(host: string, change?: Change): Board {
  const now = Date.now()
  let items = (preview.get(host)?.items || []).filter((i) => i.at > now - lifetime)
  if (change?.action === 'send') items.unshift({ text: change.text, at: now, id: uid() })
  if (change?.action === 'files') {
    for (const file of change.files)
      items.unshift({ text: '', name: file.name, file, size: file.size, at: now, id: uid() })
    if (change.text) items.unshift({ text: change.text, at: now, id: uid() })
  }
  if (change?.action === 'clear') items = []
  if (change?.action === 'remove') items = items.filter((i) => i.id !== change.id)
  let total = 0
  items = items.slice(0, 20)
  const end = items.findIndex((i) => (total += i.size || 0) > maxClipFile * 2)
  if (end >= 0) items = items.slice(0, end)
  const result = { items, rev: change ? uid() : preview.get(host)?.rev || uid() }
  preview.set(host, result)
  return result
}
function attachment(clip: Clip, base?: string): FileItem {
  const remote = base ? base + 'clip-file?id=' + encodeURIComponent(clip.id) : undefined
  const name = clip.name || ''
  return {
    name,
    size: clip.size || 0,
    id: clip.id,
    folder: false,
    parent: '',
    changed: clip.at,
    blob: clip.file,
    remote,
    motionURL: remote && (isLivePackage(name) || isMotionStill(name)) ? remote + '&motion=1' : undefined,
  }
}
function linkOf(text: string) {
  try {
    if (!/^https?:\/\/\S+$/i.test(text.trim())) return
    const u = new URL(text.trim())
    if (!u.username && !u.password) return u.href
  } catch {
    /* plain text */
  }
}
function ClipText({
  text,
  expanded = false,
  clickable = false,
}: {
  text: string
  expanded?: boolean
  clickable?: boolean
}) {
  const url = linkOf(text)
  const p = (
    <p dir="auto" className={expanded ? 'expanded' : ''}>
      {text}
    </p>
  )
  return url ? (
    clickable ? (
      <a className="clip-link" href={url} target="_blank" rel="noreferrer noopener">
        <Link2 size={17} />
        {p}
        <ArrowUpRight size={16} />
      </a>
    ) : (
      <div className="clip-link">
        <Link2 size={17} />
        {p}
      </div>
    )
  ) : (
    p
  )
}
function download(item: FileItem) {
  const src = item.remote ? item.remote + '&download=1' : URL.createObjectURL(item.blob!)
  const a = document.createElement('a')
  a.href = src
  a.download = item.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  if (item.blob) window.setTimeout(() => URL.revokeObjectURL(src), 60000)
}
async function readFile(item: FileItem) {
  if (item.blob) return item.blob
  const res = await fetch(item.remote!, { cache: 'no-store', redirect: 'error' })
  if (!res.ok) throw Error()
  const data = await res.blob()
  if (data.size !== item.size) throw Error()
  return data
}
function Attachment({ item, open }: { item: FileItem; open?: () => void }) {
  const inner = (
    <>
      <span className="art-frame" data-preview-origin={open ? item.id : undefined}>
        <FileArt item={item} />
      </span>
      <span className="two-lines">
        <strong>{item.name}</strong>
        <small>{fileSize(item.size)}</small>
      </span>
    </>
  )
  return open ? (
    <button type="button" className="clip-file open-item" onClick={open} aria-label={item.name}>
      {inner}
    </button>
  ) : (
    <div className="clip-file">{inner}</div>
  )
}
function asChange(draft: Draft): Change {
  const files = [...draft.files]
  let text = draft.text.trim() ? draft.text : ''
  if (text && new TextEncoder().encode(text).byteLength > 16384) {
    files.push(new File([text], 'Clipboard.txt', { type: 'text/plain' }))
    text = ''
  }
  return files.length ? { action: 'files', files, text } : { action: 'send', text }
}

type Props = {
  host: string
  base?: string
  shareBase?: string
  entry: Draft
  setEntry: React.Dispatch<React.SetStateAction<Draft>>
  enable?: () => void
  toast: (s: string) => void
}
export function Clipboard({ host, base, shareBase, entry, setEntry, enable, toast }: Props) {
  const t = useT()
  const [board, set] = useState(empty)
  const [loading, lock] = useState(false)
  const [error, fail] = useState('')
  const [confirm, ask] = useState('')
  const [copied, mark] = useState('')
  const [expanded, expand] = useState('')
  const [manual, select] = useState('')
  const [sharing, share] = useState('')
  const [previewID, view] = useState('')
  const [sendError, warn] = useState('')
  const [posting, setPosting] = useState(false)
  const [dropping, drop] = useState(false)
  const [sending, count] = useState('')
  const rev = useRef('')
  const pending = useRef<AbortController | null>(null)
  const writing = useRef(false)
  const copySelection = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const active = !enable
  const { draft, read, stage, consumed, access, manualPaste } = useCurrentClipboard(active, base || host)
  const editor = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (active && editor.current) return fitKeyboard(editor.current)
  }, [active])
  const refresh = useCallback(
    async (change?: Change, fromEditor = false, submitted?: Draft) => {
      if (!active || writing.current || (!change && pending.current)) return
      if (change) warn('')
      if (change?.action === 'files') {
        if (
          change.files.length + Number(!!change.text) > 20 ||
          change.files.some((f) => f.size > maxClipFile) ||
          change.files.reduce((n, f) => n + f.size, 0) > maxClipFile * 2
        ) {
          warn(
            t(
              '一次最多 20 条内容，单个 64 MB，合计 128 MB。',
              'Up to 20 items, 64 MB each and 128 MB in total.',
            ),
          )
          return
        }
      }
      pending.current?.abort()
      const ctrl = new AbortController()
      const timer = window.setTimeout(() => ctrl.abort(), change?.action === 'files' ? 180000 : 12000)
      pending.current = ctrl
      if (change) {
        writing.current = true
        setPosting(fromEditor)
        lock(true)
      }
      let sent = 0
      try {
        const apply = (result: Board | { unchanged: true }) => {
          if (pending.current !== ctrl || 'unchanged' in result) return
          set(result)
          rev.current = result.rev
        }
        if (!base) apply(sample(host, change))
        else if (change?.action === 'files') {
          for (const file of change.files) {
            count(sent + 1 + ' / ' + change.files.length)
            apply(
              await request<Board>(
                base + 'clip-file?name=' + encodeURIComponent(file.name),
                file,
                ctrl.signal,
              ),
            )
            sent++
          }
          if (change.text)
            apply(
              await request<Board>(base + 'clipboard', { action: 'send', text: change.text }, ctrl.signal),
            )
        } else {
          apply(
            await request<Board | { unchanged: true }>(
              base + 'clipboard' + (!change && rev.current ? '?rev=' + encodeURIComponent(rev.current) : ''),
              change,
              ctrl.signal,
            ),
          )
        }
        if (pending.current !== ctrl) return
        fail('')
        if (change?.action === 'files' || change?.action === 'send') {
          if (fromEditor) setEntry(blank)
          else if (submitted) consumed(submitted)
          toast(t('已添加到共享记录', 'Added to shared history'))
        }
      } catch (e) {
        if (pending.current !== ctrl) return
        const reason = ctrl.signal.aborted ? t('发送已中断', 'Transfer interrupted') : message(e)
        if (change) warn(reason)
        else fail(message(e))
        if (sent && change?.action === 'files') {
          const rest = { text: change.text, files: change.files.slice(sent) }
          if (fromEditor) setEntry(rest)
          else stage(rest)
        }
        if (!change || !(e instanceof ApiError) || [401, 403, 503].includes(e.status)) {
          rev.current = ''
          set(empty)
          view('')
        }
      } finally {
        clearTimeout(timer)
        if (pending.current === ctrl) {
          pending.current = null
          writing.current = false
          lock(false)
          setPosting(false)
          count('')
        }
      }
    },
    [active, base, host, t, stage, consumed, setEntry, toast],
  )
  useEffect(() => {
    rev.current = ''
    set(empty)
    ask('')
    select('')
    view('')
    lock(false)
    setPosting(false)
    count('')
    if (!active) return
    const sync = () => {
      if (!document.hidden) void refresh()
    }
    sync()
    const interval = window.setInterval(sync, 3500)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
      pending.current?.abort()
      pending.current = null
      writing.current = false
    }
  }, [active, refresh])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => mark(''), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  useEffect(() => {
    if (manual) copySelection.current?.select()
  }, [manual])
  async function copy(item: Clip) {
    const ok = () => {
      mark(item.id)
      stage({ text: item.text, files: [] })
      toast(t('已复制', 'Copied'))
    }
    // 100.x HTTP origins may not expose navigator.clipboard. Try a user-
    // initiated selection copy, then leave selectable text for the OS menu.
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(item.text)
        ok()
        return
      } catch {
        /* fallback */
      }
    }
    const text = document.createElement('textarea')
    text.value = item.text
    text.readOnly = true
    text.className = 'clip-bridge'
    const previous = document.activeElement
    document.body.appendChild(text)
    try {
      text.focus({ preventScroll: true })
      text.select()
      text.setSelectionRange(0, item.text.length)
      if (document.execCommand('copy')) {
        ok()
        return
      }
    } catch {
      /* use manual selection below */
    } finally {
      text.remove()
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
    select(item.text)
  }

  async function copyImage(i: Clip) {
    const item = attachment(i, base)
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': readFile(item).then(asPng) })])
        mark(i.id)
        toast(t('图片已复制', 'Image copied'))
        void read(true)
        return
      } catch {
        /* The mobile browser may only offer a long press. */
      }
    }
    view(i.id)
  }
  async function shareFile(item: FileItem) {
    if (shareBase) {
      share(item.id)
      return
    }
    try {
      const data = await readFile(item)
      const files = [new File([data], item.name, { type: data.type })]
      if (!navigator.canShare?.({ files })) throw Error()
      await navigator.share({ files })
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      toast(t('浏览器不支持直接分享此文件，可先下载。', 'Download this file to share it.'))
    }
  }
  const hasDraft = !!(draft.text.trim() || draft.files.length)
  const list = useMemo(
    () =>
      board.items
        .filter((i) => i.name)
        .map((i) => ({ ...attachment(i, base), locationName: t('快速剪贴板', 'Quick clipboard') })),
    [base, board.items, t],
  )
  const current = list.find((i) => i.id === previewID)
  const shared = list.find((i) => i.id === sharing)
  const hasEntry = !!(entry.text.trim() || entry.files.length)
  function append(files: File[]) {
    if (!files.length || posting) return
    warn('')
    setEntry((prev) => ({ ...prev, files: [...prev.files, ...files] }))
  }
  function send(fromEditor: boolean) {
    if (loading) return
    if (fromEditor) {
      if (hasEntry) void refresh(asChange(entry), true)
    } else if (hasDraft && access !== 'reading') void refresh(asChange(draft), false, draft)
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.key !== 'Enter' ||
        (!e.ctrlKey && !e.metaKey) ||
        e.isComposing ||
        document.querySelector('dialog[open]')
      )
        return
      e.preventDefault()
      // Never send the system clipboard when the user is typing a note.
      send(e.target === editor.current || hasEntry)
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  })
  if (enable)
    return (
      <div className="clipboard-empty">
        <ClipboardList size={35} strokeWidth={1.5} />
        <p>{t('开启共享后，可在设备间传递剪贴内容。', 'Enable sharing to send clips between devices.')}</p>
        <button className="text-btn" onClick={enable}>
          <Share2 size={16} />
          {t('共享设置', 'Sharing')}
        </button>
      </div>
    )
  return (
    <section
      className={'quick-clipboard' + (dropping ? ' dropping' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!loading) drop(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drop(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        drop(false)
        if (loading) return
        const next = pasted(e.dataTransfer)
        if (next.files.length) append(next.files)
        else if (next.text)
          setEntry((prev) => ({ ...prev, text: [prev.text, next.text].filter(Boolean).join('\n') }))
      }}
    >
      <header>
        <h2 className="truncate">{host}</h2>
        <RefreshButton
          label={t('刷新剪贴板', 'Refresh clipboard')}
          disabled={loading}
          refresh={() => Promise.allSettled([read(true), refresh()])}
        />
        <input
          type="file"
          hidden
          multiple
          ref={picker}
          aria-label={t('选择剪贴文件', 'Choose clipboard files')}
          onChange={(e) => {
            const files = Array.from(e.target.files || [])
            e.target.value = ''
            append(files)
          }}
        />
      </header>
      <div
        className="clip-editor"
        role="group"
        aria-label={t('新建文字', 'Compose text')}
        aria-busy={posting}
      >
        <textarea
          ref={editor}
          aria-label={t('剪贴内容', 'Clipboard text')}
          placeholder={t('输入文字或链接', 'Type text or a link')}
          rows={3}
          spellCheck={false}
          readOnly={posting}
          value={entry.text}
          onChange={(e) => {
            const text = e.target.value
            setEntry((prev) => ({ ...prev, text }))
            warn('')
          }}
          onPaste={(e) => {
            const { files } = pasted(e.clipboardData)
            if (files.length) {
              e.preventDefault()
              append(files)
            }
          }}
        />
        {!!entry.files.length && (
          <div className="clip-attachments">
            {entry.files.map((file, n) => (
              <div key={n}>
                <Attachment
                  item={attachment({
                    id: 'entry' + n,
                    at: file.lastModified,
                    text: '',
                    file,
                    name: file.name,
                    size: file.size,
                  })}
                />
                <IconButton
                  icon={X}
                  size={16}
                  disabled={posting}
                  label={t('移除附件', 'Remove attachment') + ' · ' + file.name}
                  onClick={() => {
                    setEntry((prev) => ({ ...prev, files: prev.files.filter((_, i) => i !== n) }))
                    warn('')
                  }}
                />
              </div>
            ))}
          </div>
        )}
        <div className="clip-compose-actions">
          <IconButton
            icon={Paperclip}
            size={19}
            label={t('添加附件', 'Attach files')}
            onClick={() => picker.current?.click()}
            disabled={posting}
          />
          <IconButton
            icon={ArrowUp}
            className="clip-send"
            size={22}
            label={t('发送到剪贴板', 'Send to clipboard')}
            disabled={!hasEntry || loading}
            onClick={() => send(true)}
          />
        </div>
      </div>
      {hasDraft && (
        <div
          className="clip-compose"
          role="group"
          aria-label={t('当前剪贴板', 'Current clipboard')}
          aria-busy={access === 'reading'}
        >
          <div className="clip-caption">
            <ClipboardPaste size={15} />
            {t('当前剪贴板', 'Current clipboard')}
            {manualPaste && hasDraft && (
              <IconButton
                icon={X}
                label={t('取消选择', 'Clear selection')}
                size={16}
                disabled={loading}
                onClick={() => {
                  stage(blank)
                }}
              />
            )}
          </div>
          <div className="clip-current">
            {draft.text && <ClipText text={draft.text} />}
            {draft.files.map((file, n) => (
              <Attachment
                key={n}
                item={attachment({
                  id: 'draft' + n,
                  at: 0,
                  name: file.name,
                  size: file.size,
                  text: '',
                  file,
                })}
              />
            ))}
          </div>
          <IconButton
            icon={Plus}
            className="clip-send"
            size={23}
            label={t('添加到共享记录', 'Add to shared history')}
            disabled={!hasDraft || loading || access === 'reading'}
            onClick={() => send(false)}
          />
        </div>
      )}
      {sending && (
        <div className="clip-upload" role="status">
          <progress />
          <small>{sending}</small>
          <IconButton
            label={t('取消发送', 'Cancel upload')}
            icon={X}
            size={17}
            onClick={() => pending.current?.abort()}
          />
        </div>
      )}
      {(sendError || error) && (
        <p role="alert" className="clip-error">
          {sendError || error}
        </p>
      )}
      <div className="clip-note">
        <p>{t('共享记录 · 1 小时后自动清除', 'Shared · Cleared after 1 hour')}</p>
        {!!board.items.length && (
          <button onClick={() => ask(board.rev)} disabled={loading}>
            {t('清空', 'Clear all')}
          </button>
        )}
      </div>
      <div className="clip-stack">
        {board.items.map((i) => {
          const file = i.name ? attachment(i, base) : undefined
          const image = !!file && isImage(file)
          return (
            <article key={i.id} className="clip-entry">
              {file ? (
                <Attachment item={file} open={() => view(i.id)} />
              ) : (
                <ClipText text={i.text} expanded={expanded === i.id} clickable />
              )}
              <footer>
                <time dateTime={new Date(i.at).toISOString()}>
                  {new Date(i.at).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })}
                </time>
                {!file && (i.text.length > 100 || i.text.split('\n').length > 4) && (
                  <button
                    className="clip-more"
                    onClick={() => expand(expanded === i.id ? '' : i.id)}
                    aria-expanded={expanded === i.id}
                  >
                    {expanded === i.id ? t('收起', 'Less') : t('展开', 'More')}
                    <ChevronDown size={14} />
                  </button>
                )}
                <IconButton
                  icon={Trash2}
                  size={17}
                  disabled={loading}
                  label={t('删除这条内容', 'Remove clip')}
                  onClick={() => void refresh({ action: 'remove', id: i.id })}
                />
                {file && (shareBase || typeof navigator.canShare === 'function') && (
                  <IconButton
                    icon={Share2}
                    label={t('分享附件', 'Share file')}
                    size={17}
                    onClick={() => void shareFile(file)}
                  />
                )}
                {file && (
                  <IconButton
                    icon={Download}
                    size={17}
                    label={t('下载附件', 'Download file')}
                    onClick={() => download(file)}
                  />
                )}
                {(!file || image) && (
                  <IconButton
                    icon={copied === i.id ? Check : Copy}
                    size={18}
                    label={image ? t('复制图片', 'Copy image') : t('复制', 'Copy')}
                    onClick={() => void (image ? copyImage(i) : copy(i))}
                  />
                )}
              </footer>
            </article>
          )
        })}
      </div>
      {shared && shareBase && (
        <ShareLink
          item={shared}
          url={shareBase + 'api/clip-file?id=' + encodeURIComponent(shared.id) + '&download=1'}
          clip
          close={() => share('')}
          download={() => {
            share('')
            download(shared)
          }}
        />
      )}
      {current && (
        <Viewer
          item={current}
          visible={list}
          navigate={(v) => view(v.id)}
          close={() => view('')}
          download={() => download(current)}
        />
      )}
      {confirm && (
        <Modal title={t('清空剪贴板？', 'Clear clipboard?')} className="confirm-sheet" close={() => ask('')}>
          <div className="sheet-body">
            <p>
              {t(
                '清空这台电脑的共享记录？本机剪贴板和输入框不会受影响。',
                'Clear shared history for this computer? Your local clipboard and draft will stay intact.',
              )}
            </p>
            <div className="confirm-actions">
              <button className="sub-action" onClick={() => ask('')}>
                {t('取消', 'Cancel')}
              </button>
              <button
                className="primary-action destructive"
                onClick={() => {
                  void refresh({ action: 'clear', rev: confirm })
                  ask('')
                }}
              >
                {t('清空', 'Clear all')}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {manual && (
        <Modal title={t('长按复制', 'Select and copy')} close={() => select('')}>
          <div className="sheet-body">
            <textarea
              data-initial="0"
              ref={copySelection}
              className="clip-select"
              readOnly
              value={manual}
              rows={6}
            />
          </div>
        </Modal>
      )}
    </section>
  )
}
