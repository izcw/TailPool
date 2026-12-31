import { useCallback, useEffect, useState } from 'react'
import { ArrowDownToLine, Share, Expand, Play, FileText, Files } from 'lucide-react'
import { FileArt } from './Art'
import { FilePreview } from './FilePreview'
import { PdfViewer } from './PdfViewer'
import { FileInfo } from './FileInfo'
import { IconButton, useT } from './controls'
import { isImage, isVideo, isText, ext, type FileItem } from './model'
import { ModelPreview } from './ModelPreview'
import type { FileDetails } from './FileInfo'
import { useSource, previewKind } from './storage'

type Props<T extends FileItem> = {
  item?: T
  selectedCount: number
  open: (item: T) => void
  download: (item: T) => void
  share?: (item: T) => void
}

export function InspectorPane<T extends FileItem>({ item, selectedCount, open, download, share }: Props<T>) {
  const t = useT()
  const source = item ? item.remote || item.folderInfo || item.id + ':' + item.changed : ''
  const [stats, setStats] = useState<{ source: string; data: FileDetails }>()
  const onStats = useCallback((data: FileDetails) => setStats({ source, data }), [source])
  if (!item) {
    const multiple = selectedCount > 1
    const Symbol = multiple ? Files : FileText
    return (
      <aside
        aria-label={t('文件预览', 'File preview')}
        className="file-inspector inspection-pane inspection-empty"
      >
        <Symbol aria-hidden size={30} strokeWidth={1.5} />
        <span>
          {multiple
            ? t('已选择 ' + selectedCount + ' 项', selectedCount + ' items selected')
            : t('选择文件或文件夹查看详情', 'Select a file or folder for details')}
        </span>
      </aside>
    )
  }
  const view = () => open(item)
  return (
    <FileInfo
      item={item}
      extra={stats?.source === source ? stats.data : {}}
      header={(details, pending) => (
        <>
          <div className="inspector-bar">
            {share && (
              <IconButton icon={Share} size={16} label={t('分享', 'Share')} onClick={() => share(item)} />
            )}
            <IconButton
              icon={ArrowDownToLine}
              size={17}
              label={item.folder ? t('下载 ZIP', 'Download ZIP') : t('下载文件', 'Download file')}
              onClick={() => download(item)}
            />
            <IconButton icon={Expand} size={16} label={t('打开查看', 'Open viewer')} onClick={view} />
          </div>
          <div className="inspector-preview">
            <PreviewObject
              key={source}
              item={item}
              open={view}
              sample={details.sample}
              pending={pending}
              onStats={onStats}
            />
            <strong dir="auto" className="preview-name">
              {item.name}
            </strong>
          </div>
        </>
      )}
    />
  )
}

// Reset only the per-file preview, including blob URLs and decode errors.
function PreviewObject({
  item,
  open,
  sample,
  pending,
  onStats,
}: {
  item: FileItem
  open: () => void
  sample?: string
  pending: boolean
  onStats: (data: FileDetails) => void
}) {
  const t = useT()
  const media = isImage(item) || isVideo(item)
  const src = useSource(media ? item : undefined)
  const [failed, fail] = useState(false)
  const [shortText, text] = useState(item.text?.slice(0, 2048))
  useEffect(() => {
    if (!isText(item) || !item.blob) return
    let active = true
    void item.blob
      .slice(0, 2048)
      .text()
      .then((v) => {
        if (active) text(v)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [item.blob, item.size, item.name])
  const kind = previewKind(item)
  const document =
    kind === 'other' && !item.folder && (!isText(item) || /^(csv|html?|json)$/.test(ext(item.name)))
  const model = kind === 'model' && (item.size ?? 0) <= 32 * 1024 ** 2
  const artwork = media && src && !failed
  const snippet = sample ?? shortText
  return (
    <button
      className={'preview-object' + (artwork ? ' artwork' : '')}
      aria-label={item.folder ? t('进入文件夹', 'Open folder') : t('查看原文件', 'View file')}
      onClick={open}
    >
      {document ? (
        <FilePreview compact item={item} onStats={onStats} />
      ) : kind === 'pdf' && !failed ? (
        <PdfViewer compact item={item} inspect={onStats} onFailure={fail} />
      ) : model ? (
        <ModelPreview item={item} compact onStats={onStats} />
      ) : artwork ? (
        <>
          {isVideo(item) && !item.remote ? (
            <video
              muted
              playsInline
              preload="metadata"
              src={src}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget
                onStats({ width: v.videoWidth, height: v.videoHeight })
                v.currentTime = Math.min(0.1, v.duration / 2)
              }}
              onError={() => fail(true)}
            />
          ) : (
            <img
              src={item.remote ? src + '&thumb=1' : src}
              alt=""
              decoding="async"
              draggable={false}
              onLoad={(e) => {
                const im = e.currentTarget
                if (!item.remote) onStats({ width: im.naturalWidth, height: im.naturalHeight })
              }}
              onError={() => fail(true)}
            />
          )}
          {isVideo(item) && (
            <span className="poster-play">
              <Play size={18} fill="currentColor" />
            </span>
          )}
        </>
      ) : snippet || (pending && isText(item)) ? (
        <pre>{snippet}</pre>
      ) : (
        <span className="art-frame">
          <FileArt
            item={failed ? { ...item, remote: undefined, sample: undefined, blob: undefined } : item}
          />
        </span>
      )}
    </button>
  )
}
