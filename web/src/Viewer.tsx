import { GlassTools } from './GlassUI'
import { GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass/glass-button-group'
import { GlassButton } from '@/components/liquid-glass'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Download,
  Star,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Minus,
  Plus,
  RotateCw,
} from 'lucide-react'
import { FileArt } from './Art'
import { Modal, IconButton, useNarrow, useT } from './controls'
import { ModelPreview } from './ModelPreview'
import { PdfViewer } from './PdfViewer'
import { Picture } from './Picture'
import { useLivePhoto } from './useLivePhoto'
import { usePreviewMotion } from './usePreviewMotion'
import type { Handoff, PhotoNeighbors } from './usePhotoSwipe'
import { clampZoom, fitPhoto, maxZoom } from './photoTransform'
import { useMediaToolbar } from './useMediaToolbar'
import { isImage, isMotionStill, isVideo, ext, fileSize } from './model'
import { previewKind, useSource, useLocalMotion } from './storage'
import { useTextDocument, type TextEditor } from './TextDocument'
import type { FileItem } from './model'
import { FileInfo } from './FileInfo'
import { FilePreview } from './FilePreview'
import type { FileDetails } from './FileInfo'

type Props<T extends FileItem> = {
  item: T
  close: () => void
  download: () => void
  star?: () => void
  favorite?: boolean
  visible: T[]
  navigate: (v: T) => void
  tools?: React.ReactNode
  editor?: TextEditor
}

export function Viewer<T extends FileItem>({
  item,
  close,
  download,
  star,
  favorite,
  visible,
  navigate,
  tools,
  editor,
}: Props<T>) {
  const t = useT()
  const [info, details] = useState(false)
  const [wide, expand] = useState(false)
  const [aspect, fit] = useState(1.5)
  const kind = previewKind(item)
  const framed = kind === 'image' || kind === 'video'
  const narrow = useNarrow()
  const photo = kind === 'image'
  const overlay = photo ? !(info && narrow) : kind === 'video' && narrow && !info
  const mobileVideo = kind === 'video' && narrow
  const fileView = !photo && !mobileVideo
  const viewer = usePreviewMotion(item.id, close)
  const doc = useTextDocument(item, editor, viewer.close)
  const toolbar = useMediaToolbar(
    info || doc?.editing ? undefined : overlay ? (photo ? 'image' : 'video') : fileView ? 'file' : undefined,
  )
  const handoff = useRef<Handoff | null>(null)
  const images = useMemo(
    () => (framed ? visible.filter((v) => isImage(v) || (!(photo && narrow) && isVideo(v))) : []),
    [visible, framed, photo, narrow],
  )
  const index = useMemo(() => images.findIndex((v) => v.id === item.id), [images, item.id])
  function step(by: number) {
    const next = images[index + by]
    if (index >= 0 && next) navigate(next)
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.target instanceof HTMLVideoElement ||
        (e.target instanceof Element && e.target.closest('[role="toolbar"]'))
      )
        return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (index !== -1) {
          e.preventDefault()
          step(e.key === 'ArrowLeft' ? -1 : 1)
        }
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const suffix = ext(item.name).toUpperCase()
  const localMovie =
    photo && !item.remote && isMotionStill(item.name)
      ? visible.find(
          (v) =>
            !v.folder &&
            !v.remote &&
            (v.size ?? 0) <= 64 * 1024 ** 2 &&
            v.parent === item.parent &&
            /\.mov$/i.test(v.name) &&
            v.name.slice(0, -4) === item.name.slice(0, item.name.lastIndexOf('.')),
        )
      : undefined
  const favoriteButton = star && (
    <IconButton
      icon={Star}
      size={18}
      aria-pressed={!!favorite}
      className={favorite ? 'starred' : ''}
      label={favorite ? t('取消收藏', 'Remove favorite') : t('收藏', 'Favorite')}
      onClick={star}
    />
  )
  const saveButton = <IconButton icon={Download} size={18} label={t('下载', 'Download')} onClick={download} />
  return (
    <Modal
      title={item.name}
      subtitle={[
        suffix === 'JPG' ? 'JPEG' : suffix,
        fileSize(item.size),
        index >= 0 && images.length > 1 && index + 1 + ' / ' + images.length,
      ]
        .filter(Boolean)
        .join(' · ')}
      captionAction={{ label: t('文件信息', 'File info'), pressed: info, run: () => details(!info) }}
      captionTools={
        !narrow && (
          <IconButton
            className="sheet-expand"
            icon={wide ? Minimize : Maximize}
            size={17}
            label={wide ? t('还原窗口', 'Restore window') : t('放大窗口', 'Expand window')}
            onClick={() => expand(!wide)}
          />
        )
      }
      dialogRef={viewer.ref}
      close={doc?.close ?? viewer.close}
      style={framed ? ({ '--view-ratio': aspect } as React.CSSProperties) : undefined}
      className={
        'preview-sheet quick-look' +
        (framed ? ' framed' : '') +
        (fileView ? ' file-view' : '') +
        (doc ? ' text-document' : '') +
        (doc?.editing ? ' editing' : '') +
        (overlay ? (photo ? ' media-overlay photo-view' : ' media-overlay mobile-video') : '') +
        (toolbar.hidden ? ' controls-hidden' : '') +
        (kind === 'audio' ? ' audio-view' : '') +
        (info ? ' inspecting' : '') +
        (narrow ? ' maximized mobile-viewer' : wide ? ' maximized' : '')
      }
      childrenTop={
        mobileVideo && (
          <GlassTools
            compact
            size={overlay ? 'lg' : 'md'}
            className="look-actions"
            label={t('文件操作', 'File actions')}
          >
            {favoriteButton}
            {saveButton}
          </GlassTools>
        )
      }
    >
      <Content
        key={item.id}
        doc={doc}
        tools={fileView ? undefined : tools}
        localMovie={localMovie}
        photoActions={
          photo ? (
            <>
              {favoriteButton}
              {saveButton}
            </>
          ) : undefined
        }
        item={item}
        fit={fit}
        download={download}
        info={info}
        index={index}
        count={images.length}
        neighbors={
          photo && narrow && index >= 0 && images.length > 1
            ? { previous: images[index - 1], next: images[index + 1], handoff }
            : undefined
        }
        step={step}
        onTap={toolbar.toggle}
      />
      {fileView && (
        <div className="viewer-tools">
          {doc?.formatting}
          <GlassTools
            compact
            size={narrow ? 'lg' : 'md'}
            label={t('文件操作', 'File actions')}
            className="file-actions"
          >
            {!doc?.editing && favoriteButton}
            {!doc?.editing && saveButton}
            {doc?.actions}
            {!doc?.editing && tools}
          </GlassTools>
        </div>
      )}
      {doc?.guard}
    </Modal>
  )
}
function Content({
  doc,
  localMovie,
  photoActions,
  item,
  tools,
  fit,
  download,
  info,
  index,
  count,
  neighbors,
  step,
  onTap,
}: {
  item: FileItem
  doc?: ReturnType<typeof useTextDocument>
  localMovie?: FileItem
  photoActions?: React.ReactNode
  tools?: React.ReactNode
  download: () => void
  info: boolean
  fit: (value: number) => void
  index: number
  count: number
  neighbors?: PhotoNeighbors
  step: (by: number) => void
  onTap: () => void
}) {
  const t = useT()
  const [error, fail] = useState(false)
  const text = doc?.value
  const [meta, describe] = useState<FileDetails>({})
  const [view, setView] = useState(fitPhoto)
  const { zoom } = view
  const [angle, rotate] = useState(0)
  const [aspect, measure] = useState<number>()
  useLayoutEffect(() => {
    if (aspect) fit(angle % 180 ? 1 / aspect : aspect)
  }, [aspect, fit, angle])
  const kind = previewKind(item)
  const photo = kind === 'image'
  const narrow = useNarrow()
  const mobileVideo = narrow && kind === 'video'
  const hasPhotoExtras = !!tools && count <= 1
  const localMotion = useLocalMotion(photo ? item : undefined, localMovie)
  const [photoReady, setPhotoReady] = useState(false)
  const live = useLivePhoto(photoReady && !error, item.motionURL, localMotion, info && narrow)
  const photoButtonSize = !narrow || hasPhotoExtras || live.available ? 'md' : 'lg'
  const source = useSource(photo || kind === 'video' || kind === 'audio' ? item : undefined)
  const extra = useMemo(() => {
    if (!info || text === undefined) return meta
    let lines = text ? 1 : 0,
      characters = 0,
      last = ''
    for (const c of text) {
      if (c === '\r' || (c === '\n' && last !== '\r')) lines++
      last = c
      characters++
    }
    return { ...meta, encoding: doc?.encoding, lines, characters }
  }, [meta, doc?.encoding, info, text])
  function media(el: HTMLMediaElement) {
    if (el instanceof HTMLVideoElement && el.videoWidth && el.videoHeight)
      measure(el.videoWidth / el.videoHeight)
    describe({
      width: el instanceof HTMLVideoElement ? el.videoWidth : undefined,
      height: el instanceof HTMLVideoElement ? el.videoHeight : undefined,
      seconds: Number.isFinite(el.duration) ? el.duration : undefined,
    })
  }
  function adjust(step: number) {
    setView((v) => (step ? { ...fitPhoto, zoom: clampZoom(v.zoom + step) } : fitPhoto))
  }
  useEffect(() => {
    if (!photo) return
    function key(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '+' || e.key === '=') adjust(0.5)
      if (e.key === '-') adjust(-0.5)
      if (e.key === '0') adjust(0)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [photo])
  return (
    <>
      <div className="look-body">
        <div
          className="viewer"
          onClick={
            doc && !doc.editing
              ? (e) => {
                  if (
                    e.detail !== 1 ||
                    !matchMedia('(pointer: coarse)').matches ||
                    window.getSelection()?.toString()
                  )
                    return
                  if (!(e.target as Element).closest('button, a, input, textarea, [contenteditable=true]'))
                    onTap()
                }
              : undefined
          }
        >
          {kind === 'model' ? (
            <ModelPreview item={item} onStats={describe} download={download} />
          ) : doc ? (
            doc.body
          ) : !error && (photo || kind === 'video' || kind === 'audio') && !source ? (
            <div className="live-spinner" />
          ) : !error && photo ? (
            <Picture
              src={source}
              live={live}
              ready={photoReady}
              onReady={() => setPhotoReady(true)}
              onOriginalSize={describe}
              name={item.name}
              size={item.size}
              onFailure={() => fail(true)}
              onAspect={measure}
              view={view}
              setView={setView}
              onTap={onTap}
              rotate={angle}
              swipe={step}
              neighbors={neighbors}
              fileId={item.id}
            />
          ) : !error && kind === 'video' ? (
            <video
              src={source}
              playsInline
              controls
              preload="metadata"
              onLoadedMetadata={(e) => media(e.currentTarget)}
              onError={() => fail(true)}
            />
          ) : !error && kind === 'audio' ? (
            <div className="look-audio">
              <FileArt item={item} />
              <audio
                src={source}
                controls
                preload="metadata"
                onLoadedMetadata={(e) => media(e.currentTarget)}
                onError={() => fail(true)}
              />
            </div>
          ) : kind === 'other' ? (
            <FilePreview item={item} onStats={describe} download={download} />
          ) : !error && kind === 'pdf' && ((item.size || 0) <= 67108864 || !!item.remote || !!item.blob) ? (
            <PdfViewer item={item} onFailure={fail} inspect={info ? describe : undefined} />
          ) : (
            <div className="no-preview">
              <FileArt item={item} />
              <strong>{fileSize(item.size)}</strong>
              <p>
                {error
                  ? t('预览失败，请检查文件和网络连接。', 'Check the file and network connection.')
                  : t('此文件可下载到本机打开。', 'Download this file to open it locally.')}
              </p>
              <GlassButton size="md" onClick={download}>
                {t('下载文件', 'Download file')}
              </GlassButton>
            </div>
          )}
          {!neighbors && index >= 0 && count > 1 && (
            <>
              <IconButton
                glassSize={narrow ? 'lg' : 'md'}
                className="media-step previous"
                icon={ChevronLeft}
                size={21}
                label={t('上一个', 'Previous')}
                disabled={!index}
                onClick={() => step(-1)}
              />
              <IconButton
                glassSize={narrow ? 'lg' : 'md'}
                className="media-step next"
                icon={ChevronRight}
                size={21}
                label={t('下一个', 'Next')}
                disabled={index + 1 >= count}
                onClick={() => step(1)}
              />
            </>
          )}
        </div>
        {info && (
          <FileInfo item={item} extra={extra}>
            {mobileVideo || (photo && count > 1) ? tools : null}
          </FileInfo>
        )}
      </div>
      {photo && (
        <div className="viewer-tools">
          {photoActions && (
            <GlassTools
              size={photoButtonSize}
              compact
              label={t('图片操作', 'Photo actions')}
              className="photo-actions"
            >
              {photoActions}
              {(!count || count === 1) && tools}
            </GlassTools>
          )}
          {!error && (
            <GlassTools
              size={photoButtonSize}
              compact
              label={t('查看工具', 'View tools')}
              className="look-controls"
            >
              <IconButton
                icon={Minus}
                size={18}
                label={t('缩小', 'Zoom out')}
                disabled={zoom === 1}
                onClick={() => adjust(-0.5)}
              />
              <GlassButtonGroupItem
                asChild
                className="look-percent !px-2"
                aria-label={t('适应窗口', 'Fit to window')}
                onClick={() => adjust(0)}
              >
                <button type="button">{Math.round(zoom * 100) + '%'}</button>
              </GlassButtonGroupItem>
              <IconButton
                icon={Plus}
                size={18}
                label={t('放大', 'Zoom in')}
                disabled={zoom === maxZoom}
                onClick={() => adjust(0.5)}
              />
              <GlassButtonGroupSeparator />
              <IconButton
                icon={RotateCw}
                size={18}
                label={t('向右旋转', 'Rotate clockwise')}
                onClick={() => rotate((v) => (v + 90) % 360)}
              />
            </GlassTools>
          )}
          {live.controls}
        </div>
      )}
    </>
  )
}
