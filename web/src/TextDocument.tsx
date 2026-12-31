import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Code2, Pencil, PanelTop } from 'lucide-react'
import { Confirm, IconButton, useT } from './controls'
import { content } from './storage'
import { FilePreview } from './FilePreview'
import { ext, isText, type FileItem } from './model'
import { ApiError, message } from './live/api'
import { useEditorKeys } from './useEditorKeys'

type MarkdownView = (typeof import('./MarkdownDocument'))['default']
const limit = 4 * 1024 * 1024
export type TextEditor = {
  active: boolean
  start: () => void
  save: (contents: string, etag: string) => void | Promise<void>
}
type Original = {
  value: string
  encoding: string
  bom: boolean
  crlf: boolean
  writable: boolean
  etag: string
}

// Preview and edit the same revision. The original ETag prevents overwriting a
// file changed by another device between opening the preview and pressing Save.
async function read(item: FileItem, signal: AbortSignal): Promise<Original> {
  const response = item.remote
    ? await fetch(item.remote, { signal, redirect: 'error' })
    : new Response(await content(item, signal))
  if (!response.ok) throw new ApiError(response.status, (await response.json()).error)
  if (Number(response.headers.get('content-length')) > limit) throw Error()
  const bytes = new Uint8Array(await response.arrayBuffer())
  signal.throwIfAborted()
  if (bytes.length > limit) throw Error()
  let encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255
        ? 'utf-16be'
        : 'utf-8'
  let value: string
  try {
    value = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    encoding = 'gb18030'
    value = new TextDecoder(encoding).decode(bytes)
  }
  const etag = response.headers.get('etag') || ''
  return {
    value: value.replace(/\r\n/g, '\n'),
    encoding: encoding.toUpperCase(),
    bom: bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191,
    crlf: value.includes('\r\n'),
    writable: encoding === 'utf-8' && !bytes.includes(0) && (!item.remote || !!etag),
    etag,
  }
}

export function useTextDocument(item: FileItem, editor: TextEditor | undefined, close: () => void) {
  const t = useT()
  const text = isText(item)
  const markdown = text && /^(md|markdown)$/.test(ext(item.name))
  const editing = !!editor?.active
  const formatted = !editing && /^(csv|tsv|html?|json|xhtml)$/.test(ext(item.name))
  const [original, loaded] = useState<Original>()
  const [draft, change] = useState<string>()
  const [richDirty, markRich] = useState(false)
  const snapshot = useRef<(() => string) | undefined>(undefined)
  const updateSnapshot = useCallback((next?: () => string) => {
    snapshot.current = next
    markRich(!!next)
  }, [])
  const [failure, fail] = useState('')
  const [busy, saving] = useState(false)
  const [discard, confirm] = useState(false)
  const [source, showSource] = useState(false)
  const [MarkdownDocument, mount] = useState<MarkdownView>()
  const [unavailable, fallback] = useState(false)
  const [tools, setTools] = useState<HTMLDivElement | null>(null)
  const value = draft ?? original?.value
  const dirty = editing && !!original && (richDirty || value !== original.value)
  const allowed = !!original?.writable && dirty && !discard && !busy

  // Load the headless editor in parallel with the Markdown file. If the
  // service disconnects mid-load, the source and unsaved edits stay usable.
  useEffect(() => {
    if (!markdown || MarkdownDocument || source) return
    let active = true
    import('./MarkdownDocument').then(
      (module) => {
        if (active) mount(() => module.default)
      },
      () => {
        if (!active) return
        fallback(true)
        showSource(true)
      },
    )
    return () => {
      active = false
    }
  }, [markdown, MarkdownDocument, source])

  useEffect(() => {
    if (!text) return
    const ctrl = new AbortController()
    read(item, ctrl.signal)
      .then((v) => {
        if (!ctrl.signal.aborted) loaded(v)
      })
      .catch((error) => {
        if (!ctrl.signal.aborted)
          fail(error instanceof ApiError ? error.message : t('无法读取文本。', 'Could not read this file.'))
      })
    return () => ctrl.abort()
  }, [item.id, item.blob, item.remote, item.name, item.sample, item.text, item.changed, text])

  function contents() {
    try {
      return snapshot.current?.() ?? value
    } catch {
      fail(t('无法转换为 Markdown，请检查最后的修改。', 'Could not export Markdown. Check your last edit.'))
    }
  }
  function switchMode() {
    if (snapshot.current) {
      const next = contents()
      if (next === undefined) return
      change(next)
      updateSnapshot()
    }
    fallback(false)
    showSource(!source)
  }
  async function save() {
    if (!allowed || !editor || !original) return
    const current = contents()
    if (current === undefined) return
    const result = (original.bom ? '\ufeff' : '') + (original.crlf ? current.replace(/\n/g, '\r\n') : current)
    if (new Blob([result]).size > limit) {
      fail(t('文本不能超过 4 MiB。', 'Text cannot exceed 4 MiB.'))
      return
    }
    saving(true)
    fail('')
    try {
      await editor.save(result, original.etag)
    } catch (error) {
      fail(message(error))
    } finally {
      saving(false)
    }
  }
  useEditorKeys(editing, dirty, allowed ? save : undefined)

  if (!text) return
  const invalid = editing && original && !original.writable
  const notice = invalid
    ? t('仅支持编辑 UTF-8 文本。', 'Only UTF-8 text can be edited.')
    : failure ||
      (unavailable &&
        t('排版视图暂时不可用，已切换为源码。', 'Visual mode is unavailable. Showing Markdown source.'))
  const actions = (
    <>
      {formatted && (
        <IconButton
          label={source ? t('排版视图', 'Formatted view') : t('查看源码', 'View source')}
          icon={source ? PanelTop : Code2}
          onClick={switchMode}
          aria-pressed={source}
        />
      )}
      {markdown && (
        <IconButton
          label={source ? t('所见即所得', 'Visual mode') : t('Markdown 源码', 'Markdown source')}
          icon={source ? PanelTop : Code2}
          onClick={switchMode}
          aria-pressed={source}
          disabled={busy}
        />
      )}
      {editor &&
        (editing ? (
          <IconButton
            icon={Check}
            label={t('保存', 'Save')}
            className="save-edit"
            aria-keyshortcuts="Control+S Meta+S"
            onClick={save}
            disabled={!allowed}
          />
        ) : (
          <IconButton icon={Pencil} label={t('编辑', 'Edit')} onClick={editor.start} />
        ))}
    </>
  )
  const status = <div className="live-spinner" role="status" aria-label={t('正在加载', 'Loading')} />
  const body =
    value === undefined ? (
      notice ? null : (
        status
      )
    ) : formatted && !source ? (
      <FilePreview
        item={{
          ...item,
          remote: undefined,
          blob: undefined,
          sample: undefined,
          text: value,
          size: undefined,
        }}
      />
    ) : markdown && !source ? (
      MarkdownDocument ? (
        <MarkdownDocument
          value={value}
          file={item.remote}
          tools={tools}
          editable={editing && !invalid && !busy}
          change={updateSnapshot}
          showSource={() => {
            fallback(true)
            showSource(true)
          }}
        />
      ) : (
        status
      )
    ) : editing && !invalid ? (
      <textarea
        aria-label={t('编辑内容', 'File contents')}
        className="live-editor"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        autoFocus
        value={value}
        disabled={busy}
        onChange={(e) => change(e.target.value)}
      />
    ) : !value ? (
      <span className="muted">{t('空文件', 'Empty file')}</span>
    ) : (
      <pre>{value}</pre>
    )

  return {
    editing,
    value: original?.value,
    encoding: original?.encoding,
    formatting: markdown && !source && editing && !invalid && <div className="md-tools" ref={setTools} />,
    actions,
    body: (
      <>
        {body}
        {notice && (
          <p role="alert" className="document-error">
            {notice}
          </p>
        )}
      </>
    ),
    close: () => {
      if (busy) return
      if (dirty) confirm(true)
      else close()
    },
    guard:
      discard &&
      (item.remote ? (
        <Confirm
          close={() => confirm(false)}
          prompt={{
            title: t('放弃更改', 'Discard changes'),
            detail: t('尚未保存的编辑会丢失。', 'Unsaved changes will be lost.'),
            accept: t('放弃', 'Discard'),
            danger: true,
            run: close,
          }}
        />
      ) : (
        <div className="guard">
          <button onClick={() => confirm(false)}>{t('继续编辑', 'Continue editing')}</button>
          <button className="red" onClick={close}>
            {t('放弃更改', 'Discard changes')}
          </button>
        </div>
      )),
  }
}
