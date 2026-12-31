import { useEffect, useMemo, useState } from 'react'
import { Folder, LockKeyhole, FileSearch, ChevronRight } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { useT } from '../controls'
import { ext, fileSize, uid } from '../model'
import { FileIcon } from '../FileIcon'
import { column } from './table'
import type { Bytes } from './source'
import type { Table, Article, Archive, FileSummary } from './types'

export function SheetView({ table }: { table: Table }) {
  const t = useT()
  const { rows, colStart = 0, rowStart = 0 } = table
  const cols = rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (!cols) return <div className="reader-notice">{t('工作表为空', 'Empty sheet')}</div>
  const labels = Array.from({ length: cols }, (_, i) => column(i + colStart))
  return (
    <div className="reader-scroll read-sheet">
      <table aria-label={t('表格内容', 'Sheet contents')}>
        <thead>
          <tr>
            <th aria-hidden />
            {labels.map((v) => (
              <th key={v} scope="col">
                {v}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              <th scope="row">{rowStart + i + 1}</th>
              {labels.map((label, j) => (
                <td key={label} dir="auto">
                  {row[j]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function PictureView({ image, alt }: { image: Blob; alt?: string }) {
  const t = useT()
  const [url, show] = useState('')
  const [bad, fail] = useState(false)
  useEffect(() => {
    const source = URL.createObjectURL(image)
    show(source)
    fail(false)
    return () => URL.revokeObjectURL(source)
  }, [image])
  if (bad)
    return (
      <div className="reader-notice">
        {alt} · {t('图片无法解码', 'Cannot decode image')}
      </div>
    )
  return url ? (
    <img className="read-picture" src={url} alt={alt || ''} draggable={false} onError={() => fail(true)} />
  ) : null
}

export function ArticleView({ page }: { page: Article }) {
  const t = useT()
  if (!page.blocks.length)
    return <div className="reader-notice">{t('当前页没有可显示的内容', 'No content on this page')}</div>
  return (
    <div className="reader-scroll read-article">
      <article className={page.slide ? 'read-slide' : ''}>
        {page.blocks.map((b, i) => {
          if (b.kind === 'image') return <PictureView key={i} image={b.blob} alt={b.alt} />
          if (b.kind === 'grid')
            return (
              <div className="read-grid" key={i}>
                <table>
                  <tbody>
                    {b.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((value, j) => (
                          <td key={j} dir="auto">
                            {value}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          const Tag =
            b.kind === 'title'
              ? 'h1'
              : b.kind === 'heading'
                ? 'h2'
                : b.kind === 'quote'
                  ? 'blockquote'
                  : b.kind === 'code'
                    ? 'code'
                    : 'p'
          return (
            <Tag key={i} dir="auto" className={b.kind === 'bullet' ? 'read-bullet' : ''}>
              {b.spans?.length
                ? b.spans.map((s, j) => (
                    <span
                      key={j}
                      style={{
                        fontWeight: s.bold ? 650 : undefined,
                        fontStyle: s.italic ? 'italic' : undefined,
                      }}
                    >
                      {s.text}
                    </span>
                  ))
                : b.text}
            </Tag>
          )
        })}
      </article>
    </div>
  )
}

export type Member = { name: string; read: (signal: AbortSignal) => Promise<Bytes> }
export function ArchiveView({
  page,
  compact,
  open,
}: {
  page: Archive
  compact: boolean
  open?: (target: Member) => void
}) {
  const t = useT()
  const [query, find] = useState('')
  const [limit, extend] = useState(compact ? 6 : 150)
  const items = useMemo(() => {
    const term = query.toLowerCase().trim()
    return term ? page.entries.filter((e) => e.name.toLowerCase().includes(term)) : page.entries
  }, [page, query])
  return (
    <div className="read-archive">
      {!compact && (
        <div className="archive-title">
          <span>
            {page.format} · {items.length}
            {t(' 项', ' entries')}
          </span>
          {page.entries.length > 4 && (
            <GlassInput
              className="pf-field"
              size="sm"
              value={query}
              aria-label={t('搜索压缩包', 'Search archive')}
              placeholder={t('搜索文件', 'Search files')}
              onValueChange={(v) => {
                find(v)
                extend(150)
              }}
            />
          )}
        </div>
      )}
      <div className="reader-scroll" key={query}>
        {items.length ? (
          items.slice(0, limit).map((item, i) => {
            const read = !compact && open && page.member?.(item)
            const fields = (
              <>
                {item.folder ? (
                  <Folder size={22} className="archive-folder" />
                ) : (
                  <FileIcon suffix={ext(item.name)} />
                )}
                <span title={item.name} dir="auto">
                  {item.name}
                </span>
                {item.encrypted && <LockKeyhole size={14} aria-label={t('已加密', 'Encrypted')} />}
                <small>{item.folder ? '' : fileSize(item.size)}</small>
              </>
            )
            return read && open ? (
              <button
                key={i}
                type="button"
                className="archive-row"
                aria-label={t('预览 ', 'Preview ') + item.name}
                onClick={() => open({ name: item.name, read })}
              >
                {fields}
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            ) : (
              <div className="archive-row" key={i}>
                {fields}
              </div>
            )
          })
        ) : (
          <div className="reader-notice">
            <FileSearch size={24} />
            {query ? t('没有匹配的项目', 'No results') : t('压缩包为空', 'Empty archive')}
          </div>
        )}
        {!compact && items.length > limit && (
          <div className="archive-more">
            <GlassButton size="sm" onClick={() => extend(limit + 150)}>
              {t('显示更多', 'Show more')}
            </GlassButton>
          </div>
        )}
      </div>
    </div>
  )
}

export function FontView({ data, compact }: { data: Bytes; compact: boolean }) {
  const [family, setFamily] = useState('')
  const t = useT()
  const [value, type] = useState(t('你好，世界 · Hello World', 'Hello World · 你好，世界'))
  useEffect(() => {
    let active = true
    const name = 'pf-font-' + uid().replace(/[^a-z0-9]/gi, '')
    const font = new FontFace(name, data)
    font
      .load()
      .then(() => {
        if (!active) return
        document.fonts.add(font)
        setFamily(name)
      })
      .catch(() => {
        if (active) setFamily('error')
      })
    return () => {
      active = false
      document.fonts.delete(font)
    }
  }, [data])
  if (!family) return <div className="live-spinner" />
  if (family === 'error')
    return <div className="reader-notice">{t('无法载入此字体', 'Cannot load font')}</div>
  return (
    <div className="reader-scroll read-font">
      {!compact && (
        <GlassInput
          value={value}
          onValueChange={type}
          maxLength={120}
          size="md"
          className="pf-field"
          placeholder={t('输入预览文字', 'Type a sample')}
          aria-label={t('预览文字', 'Sample text')}
        />
      )}
      <div style={{ fontFamily: family }} dir="auto">
        <p>Aa 字</p>
        <p>{value}</p>
        <p>ABCDEFGHIJKLMNOPQRSTUVWXYZ</p>
        <p>abcdefghijklmnopqrstuvwxyz</p>
        <p>0123456789 &amp; ? ! @ # % ( )</p>
      </div>
    </div>
  )
}

export function SummaryView({ page, compact, name }: { page: FileSummary; compact: boolean; name: string }) {
  const t = useT()
  const labels: Record<string, string> = {
    'page-size': t('每页大小', 'Page size'),
    pages: t('页数', 'Pages'),
    encoding: t('编码', 'Encoding'),
    architecture: t('架构', 'Architecture'),
    sections: t('区段数', 'Sections'),
    dimensions: t('尺寸', 'Dimensions'),
    channels: t('通道数', 'Channels'),
    depth: t('位深', 'Bit depth'),
    tracks: t('音轨', 'Tracks'),
    version: t('版本', 'Version'),
  }
  const notice = {
    locked: t('文件已加密，需在原应用中打开', 'Open this encrypted file in its original app.'),
    limit: t('文件太大，无法预览', 'This file is too large to preview.'),
    damaged: t('无法解码文件内容', 'This file could not be decoded.'),
    unsupported: t('此格式暂不支持预览', 'No preview available for this format.'),
  }[page.reason ?? 'unsupported']
  return (
    <div className="reader-scroll read-summary">
      <FileIcon suffix={ext(name)} />
      {!compact && page.format && <strong>{page.format}</strong>}
      <p role="status">{notice}</p>
      {!compact && page.facts && (
        <dl>
          {page.facts.map(([k, v]) => (
            <div key={k}>
              <dt>{labels[k]}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
