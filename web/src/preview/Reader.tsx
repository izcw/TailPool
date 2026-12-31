import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ChevronDown, Download, FileWarning } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassTools } from '../GlassUI'
import { useT, IconButton } from '../controls'
import { PdfViewer } from '../PdfViewer'
import type { FileItem } from '../model'
import type { PreviewProps } from '../FilePreview'
import type { Page, Publication } from './types'
import { readPreview } from './read'
import { type Member, ArticleView, ArchiveView, SummaryView, FontView, PictureView, SheetView } from './Views'
import './reader.css'

function MemberPreview({ member, back }: { member: Member; back: () => void }) {
  const t = useT()
  const [file, load] = useState<FileItem | null>()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    member
      .read(signal)
      .then((bytes) => {
        if (signal.aborted) return
        const name = member.name.split('/').at(-1) || member.name
        load({
          id: member.name,
          parent: '',
          folder: false,
          name,
          size: bytes.length,
          changed: 0,
          blob: new Blob([bytes]),
        })
      })
      .catch(() => {
        if (!signal.aborted) load(null)
      })
    return () => controller.abort()
  }, [member])
  return (
    <>
      <div className="member-title">
        <IconButton label={t('返回压缩包', 'Back to archive')} icon={ChevronLeft} onClick={back} />
        <span title={member.name} dir="auto">
          {member.name}
        </span>
      </div>
      {file ? (
        <Reader item={file} nested />
      ) : file === null ? (
        <div className="reader-notice">{t('无法读取压缩包内的文件', 'Could not read the archive entry')}</div>
      ) : (
        <div role="status" className="live-spinner" aria-label={t('正在打开', 'Opening')} />
      )}
    </>
  )
}
function RenderPage({
  page,
  compact,
  item,
  onStats,
  nested,
}: {
  page: Page
  compact: boolean
  item: FileItem
  onStats?: PreviewProps['onStats']
  nested?: boolean
}) {
  const t = useT()
  const [member, open] = useState<Member>()
  const [pdfFailed, failPDF] = useState(false)
  switch (page.kind) {
    case 'pdf':
      return pdfFailed ? (
        <div className="reader-notice">{t('无法读取此文件的 PDF 内容', 'Cannot open the embedded PDF')}</div>
      ) : (
        <PdfViewer compact={compact} item={item} onFailure={failPDF} inspect={onStats} />
      )
    case 'article':
      return <ArticleView page={page} />
    case 'archive':
      return (
        <>
          <div className="archive-index" hidden={!!member}>
            <ArchiveView page={page} compact={compact} open={nested || compact ? undefined : open} />
          </div>
          {member && <MemberPreview member={member} back={() => open(undefined)} />}
        </>
      )
    case 'summary':
      return <SummaryView page={page} compact={compact} name={item.name} />
    case 'image':
      return <PictureView image={page.blob} alt={item.name} />
    case 'font':
      return <FontView data={page.data} compact={compact} />
    case 'palette':
      return (
        <div className="reader-scroll swatches">
          {page.colors.map((c, i) => (
            <div key={i}>
              <span style={{ background: c }} />
              {c}
            </div>
          ))}
        </div>
      )
    case 'plain':
      return page.value ? (
        <div className="reader-scroll read-plain">{page.value}</div>
      ) : (
        <div className="reader-notice">{t('空文件', 'Empty file')}</div>
      )
    case 'table':
      return <SheetView table={page} />
  }
}

function Pager({
  pages,
  index,
  turn,
}: {
  pages: NonNullable<Publication['pages']>
  index: number
  turn: (n: number) => void
}) {
  const t = useT()
  const names = pages.labels
  const label =
    pages.mode === 'sheets'
      ? t('工作表', 'Sheet')
      : pages.mode === 'slides'
        ? t('幻灯片', 'Slide')
        : pages.mode === 'images'
          ? t('图片', 'Image')
          : t('章节', 'Chapter')
  return (
    <div className="reader-pages">
      <span className="page-position">
        {index + 1} / {names.length}
      </span>
      <label className="page-picker">
        <span dir="auto">
          {pages.mode === 'slides' ? label + ' ' : ''}
          {names[index]}
        </span>
        <ChevronDown size={14} />
        <select value={index} aria-label={label} onChange={(e) => turn(Number(e.target.value))}>
          {names.map((name, i) => (
            <option value={i} key={i}>
              {pages.mode === 'slides' ? label + ' ' : ''}
              {name.slice(0, 100)}
            </option>
          ))}
        </select>
      </label>
      <GlassTools compact label={label} size="sm">
        <IconButton
          icon={ChevronLeft}
          size={16}
          label={t('上一页', 'Previous page')}
          onClick={() => turn(index - 1)}
          disabled={!index}
        />
        <IconButton
          icon={ChevronRight}
          size={16}
          label={t('下一页', 'Next page')}
          onClick={() => turn(index + 1)}
          disabled={index + 1 >= names.length}
        />
      </GlassTools>
    </div>
  )
}

export default function Reader({
  item,
  compact = false,
  onStats,
  download,
  nested = false,
}: PreviewProps & { nested?: boolean }) {
  const t = useT()
  const [book, setBook] = useState<Publication>()
  const [index, turn] = useState(0)
  const [current, show] = useState<{ index: number; page?: Page }>()
  const [failed, fail] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    const { signal } = ctrl
    turn(0)
    setBook(undefined)
    show(undefined)
    fail(false)
    // Briefly defer inspector work when stepping through a list of documents.
    const read = () => {
      readPreview(item, compact, signal)
        .then((result) => {
          if (signal.aborted) return
          setBook(result)
          if (result.details) onStats?.(result.details)
        })
        .catch(() => {
          if (!signal.aborted) fail(true)
        })
    }
    const timer = compact ? window.setTimeout(read, 110) : undefined
    if (!compact) read()
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [
    item.id,
    item.remote,
    item.changed,
    item.name,
    item.size,
    item.blob,
    item.text,
    item.sample,
    compact,
    onStats,
    attempt,
  ])
  useEffect(() => {
    if (!book?.pages || index === 0) return
    const ctrl = new AbortController()
    const { signal } = ctrl
    show(undefined)
    book.pages
      .load(index, signal)
      .then((page) => {
        if (!signal.aborted) show({ index, page })
      })
      .catch(() => {
        if (!signal.aborted) show({ index })
      })
    return () => ctrl.abort()
  }, [index, book])
  const page = index === 0 ? book?.first : current?.index === index ? current.page : undefined
  const error = failed || (!page && current?.index === index)
  let notice: ReactNode
  if (page && 'partial' in page && page.partial)
    notice =
      page.kind === 'archive'
        ? t('无法完整解析，以下为文件包目录', 'Showing package contents instead of the full document')
        : t(
            '仅显示部分内容，下载原文件可查看全部',
            'Partial preview. Download the original for the full content.',
          )
  if (page?.kind === 'image' && page.extracted) notice = t('文件内嵌预览图', 'Embedded preview')
  return (
    <div className={'file-reader' + (compact ? ' compact' : '')} aria-busy={!page && !error}>
      {!compact && book?.pages && book.pages.labels.length > 1 && (
        <Pager pages={book.pages} index={index} turn={turn} />
      )}
      {page ? (
        <RenderPage key={index} item={item} page={page} compact={compact} onStats={onStats} nested={nested} />
      ) : error ? (
        <div className="reader-notice">
          <FileWarning size={24} strokeWidth={1.6} />
          {t('无法读取预览', 'Could not read preview')}
          {!compact && (
            <div className="reader-retry">
              <GlassButton size="sm" onClick={() => retry((v) => v + 1)}>
                {t('重试', 'Retry')}
              </GlassButton>
              {download && (
                <GlassButton size="sm" onClick={download}>
                  <Download size={15} />
                  {t('下载原文件', 'Download original')}
                </GlassButton>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="live-spinner" role="status" aria-label={t('正在加载', 'Loading')} />
      )}
      {!compact && notice && <small className="reader-note">{notice}</small>}
    </div>
  )
}
