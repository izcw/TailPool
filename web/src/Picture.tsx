import { useLayoutEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { clampZoom, fitPhoto, placePhoto, wheelFactor, zoomAt } from './photoTransform'
import type { PhotoView } from './photoTransform'
import { useT } from './controls'
import { ext, isLivePackage } from './model'
import type { useLivePhoto } from './useLivePhoto'
import { usePhotoSwipe, listedPhoto, type PhotoNeighbors } from './usePhotoSwipe'

import { apiHeaders } from './live/api'
import { acquirePhoto, canCachePhoto, forgetPhoto } from './photoCache'

// Keep object URLs scoped to image display. Downloads, editing and file
// checks continue to go to the selected device.
function useViewedPhoto(url: string | undefined, size: number) {
  const [loaded, setLoaded] = useState<{ key: string; src: string }>()
  const key = url && canCachePhoto(url, size) ? url : undefined
  useLayoutEffect(() => {
    if (!key) return
    let open = true
    const lease = acquirePhoto(key, apiHeaders(key))
    if (lease.address) setLoaded({ key, src: lease.address })
    else
      void lease.result.then((src) => {
        if (open) setLoaded({ key, src })
      })
    return () => {
      open = false
      lease.release()
    }
  }, [key])
  return key ? (loaded?.key === key ? loaded.src : undefined) : url
}

// Reuse the already decoded list thumbnail without requesting a second
// thumbnail. Keep its original aspect ratio, even when its list tile crops it.
function Underlay({
  fileId,
  src,
  onAspect,
  incoming,
}: {
  fileId: string
  src: string
  onAspect?: (v: number) => void
  incoming?: HTMLCanvasElement
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current!
    if (incoming) {
      canvas.width = incoming.width
      canvas.height = incoming.height
      canvas.getContext('2d')?.drawImage(incoming, 0, 0)
      onAspect?.(canvas.width / canvas.height)
      canvas.classList.add('ready')
      return
    }
    // Local thumbnails have no server URL. The file ID also works for
    // uploads whose list tile and viewer have different Blob URLs.
    const image = src.startsWith('/api/')
      ? listedPhoto(src)
      : document.querySelector<HTMLImageElement>(`[data-row="${CSS.escape(fileId)}"] .thumbnail > img`)
    if (!image) return
    const draw = () => {
      const { naturalWidth: w, naturalHeight: h } = image
      if (!w || !h || !image.complete) return
      const scale = Math.min(1, 512 / Math.max(w, h))
      canvas.width = Math.max(1, Math.round(w * scale))
      canvas.height = Math.max(1, Math.round(h * scale))
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
        onAspect?.(w / h)
        canvas.classList.add('ready')
      }
    }
    draw()
    image.addEventListener('load', draw)
    return () => image.removeEventListener('load', draw)
  }, [fileId, src, onAspect, incoming])
  return <canvas className="preview-underlay" aria-hidden ref={ref} />
}

type Point = { x: number; y: number }

function geometry(stage: HTMLDivElement, rotate: number) {
  const { width, height, left, top } = stage.getBoundingClientRect()
  const image = stage.querySelector<HTMLImageElement>('img.ready')
  const ratio =
    image?.naturalWidth && image.naturalHeight
      ? rotate % 180
        ? image.naturalHeight / image.naturalWidth
        : image.naturalWidth / image.naturalHeight
      : width / height
  return { width, height, left, top, ratio }
}
function point(frame: DOMRect | ReturnType<typeof geometry>, x: number, y: number) {
  return { x: x - frame.left - frame.width / 2, y: y - frame.top - frame.height / 2 }
}

export function Picture({
  fileId,
  neighbors,
  live,
  ready,
  onReady,
  src,
  name,
  size = 0,
  onFailure,
  onOriginalSize,
  onAspect,
  view,
  setView,
  onTap,
  rotate,
  swipe,
}: {
  fileId: string
  neighbors?: PhotoNeighbors
  live: ReturnType<typeof useLivePhoto>
  ready: boolean
  onReady: () => void
  view: PhotoView
  setView: Dispatch<SetStateAction<PhotoView>>
  onTap: () => void
  rotate: number
  swipe: (by: number) => void
  src: string
  name: string
  size?: number
  onFailure: () => void
  onAspect?: (v: number) => void
  onOriginalSize?: (size: { width: number; height: number }) => void
}) {
  const t = useT()
  const stage = useRef<HTMLDivElement>(null)
  const { zoom } = view
  const pages = usePhotoSwipe(neighbors, swipe, zoom, rotate)
  const incoming = neighbors?.handoff.current
  useLayoutEffect(() => {
    if (incoming && neighbors) neighbors.handoff.current = null
  }, [incoming, neighbors])
  const touches = useRef(new Map<number, Point>())
  const drag = useRef<
    (Point & { id: number; origin: PhotoView; swipe: boolean; tap: boolean; time: number }) | null
  >(null)
  const gesture = useRef<{ distance: number; start: PhotoView; anchor: Point } | null>(null)
  const lastTouch = useRef(false)
  const pendingTap = useRef<(Point & { timer: number }) | null>(null)

  function center() {
    const [a, b] = Array.from(touches.current.values())
    return {
      anchor: point(stage.current!.getBoundingClientRect(), (a.x + b.x) / 2, (a.y + b.y) / 2),
      distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
    }
  }
  function doubleTap(x: number, y: number) {
    const frame = geometry(stage.current!, rotate)
    setView((v) => (v.zoom === 1 ? zoomAt(frame, v, 2, point(frame, x, y)) : fitPhoto))
  }
  function cancelTap() {
    if (pendingTap.current) window.clearTimeout(pendingTap.current.timer)
    pendingTap.current = null
  }
  function tap(x: number, y: number) {
    const previous = pendingTap.current
    cancelTap()
    if (previous && Math.hypot(previous.x - x, previous.y - y) < 32) {
      doubleTap(x, y)
      return
    }
    // Wait for a possible second tap so zooming never flashes the bars.
    const timer = window.setTimeout(() => {
      pendingTap.current = null
      onTap()
    }, 240)
    pendingTap.current = { x, y, timer }
  }
  useLayoutEffect(() => cancelTap, [])
  useLayoutEffect(() => {
    const photo = stage.current!
    // Also accept wheel input above the translucent controls, but never
    // take scroll events from a neighboring file inspector or another view.
    const surface = photo.closest<HTMLElement>('.sheet-inner') || photo
    function wheel(e: WheelEvent) {
      if (!e.deltaY || e.defaultPrevented) return
      const frame = geometry(photo, rotate)
      const anchor = point(frame, e.clientX, e.clientY)
      if (
        !frame.width ||
        !frame.height ||
        Math.abs(anchor.x) > frame.width / 2 ||
        Math.abs(anchor.y) > frame.height / 2
      )
        return
      e.preventDefault()
      const factor = wheelFactor(e.deltaY, e.deltaMode, frame.height)
      setView((v) => zoomAt(frame, v, v.zoom * factor, anchor))
    }
    surface.addEventListener('wheel', wheel, { passive: false })
    return () => surface.removeEventListener('wheel', wheel)
  }, [rotate, setView])
  useLayoutEffect(() => {
    function recenter() {
      if (!gesture.current) setView((v) => (v.x || v.y ? { ...fitPhoto, zoom: v.zoom } : v))
    }
    recenter()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(recenter)
    observer.observe(stage.current!)
    return () => observer.disconnect()
  }, [rotate, setView])
  const suffix = ext(name)
  const service = src.startsWith('/api/')
  const jpeg = /^(jpg|jpeg|jpe)$/.test(suffix)
  const needsConversion = isLivePackage(name) || /^(heic|heif|tif|tiff|hif)$/.test(suffix)
  // Never queue a native JPEG behind the server's resize worker. A ready
  // viewing copy is cheap to display. Otherwise fit streams the original.
  const limit = jpeg || suffix === 'png' ? 64 : 16
  const reduce = service && (needsConversion || size > limit * 1024 * 1024)
  const [tried, retry] = useState(false)
  const converted = tried ? !reduce : reduce
  const fit = !converted && service && jpeg && size > 2 * 1024 * 1024 && !tried
  const [screenCopy, scaled] = useState(false)
  const [fetchOriginal, loadOriginal] = useState(false)
  const [originalReady, displayOriginal] = useState(false)
  useLayoutEffect(() => {
    if (zoom > 1 && (screenCopy || (converted && !needsConversion && !tried))) loadOriginal(true)
  }, [screenCopy, zoom, converted, needsConversion, tried])
  const url = converted ? src + '&preview=1' : fit ? src + '&fit=1' : src
  const pictureURL = useViewedPhoto(url, size)
  const originalURL = useViewedPhoto(fetchOriginal ? src : undefined, size)
  return (
    <div
      ref={stage}
      className={
        'picture-stage' +
        (live.available ? ' live-photo' : '') +
        (zoom > 1 ? ' zoomed' : '') +
        (rotate % 180 ? ' quarter' : '')
      }
      aria-busy={!ready}
      style={
        {
          '--photo-scale': zoom,
          '--photo-rotation': rotate + 'deg',
          '--photo-x': view.x + 'px',
          '--photo-y': view.y + 'px',
        } as React.CSSProperties
      }
      onContextMenu={(e) => {
        if (lastTouch.current || matchMedia('(pointer: coarse)').matches) e.preventDefault()
      }}
      onDragStart={(e) => e.preventDefault()}
      onDoubleClick={(e) => {
        if (!lastTouch.current) doubleTap(e.clientX, e.clientY)
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || pages.busy()) return
        lastTouch.current = e.pointerType === 'touch' || e.pointerType === 'pen'
        if (lastTouch.current) {
          if (touches.current.size >= 2) return
          touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        }
        if (e.nativeEvent.isTrusted) e.currentTarget.setPointerCapture(e.pointerId)
        if (touches.current.size === 2) {
          pages.clear()
          live.endHold()
          cancelTap()
          gesture.current = { ...center(), start: view }
          drag.current = null
        } else if (e.isPrimary) {
          if (zoom === 1 && !lastTouch.current && !matchMedia('(pointer: coarse)').matches) live.beginHold()
          drag.current = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            origin: view,
            swipe: lastTouch.current,
            tap: lastTouch.current,
            time: e.timeStamp,
          }
        }
      }}
      onPointerMove={(e) => {
        if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        const pinch = gesture.current
        if (pinch && touches.current.size === 2) {
          const mid = center()
          const scale = clampZoom(
            Math.round(((pinch.start.zoom * mid.distance) / pinch.distance) * 100) / 100,
          )
          setView(zoomAt(geometry(e.currentTarget, rotate), pinch.start, scale, pinch.anchor, mid.anchor))
          return
        }
        const start = drag.current
        if (!start || start.id !== e.pointerId) return
        const dx = e.clientX - start.x,
          dy = e.clientY - start.y
        if (Math.hypot(dx, dy) > 9) {
          start.tap = false
          if (live.endHold() || (!pages.active() && Math.abs(dy) > Math.abs(dx))) start.swipe = false
          cancelTap()
        }
        if (start.swipe && !start.tap && zoom === 1) pages.move(dx, e.timeStamp)
        if (zoom !== 1)
          setView(
            placePhoto(geometry(e.currentTarget, rotate), zoom, start.origin.x + dx, start.origin.y + dy),
          )
      }}
      onPointerUp={(e) => {
        const heldLive = live.endHold()
        const start = drag.current
        if (touches.current.delete(e.pointerId) && gesture.current) {
          gesture.current = null
          const [other] = touches.current
          if (other)
            drag.current = {
              id: other[0],
              ...other[1],
              origin: view,
              swipe: false,
              tap: false,
              time: e.timeStamp,
            }
          return
        }
        if (!start || start.id !== e.pointerId) return
        drag.current = null
        const dx = e.clientX - start.x,
          dy = e.clientY - start.y
        if (heldLive) {
          cancelTap()
          return
        }
        if (
          zoom === 1 &&
          start.swipe &&
          (pages.active() || (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.7))
        ) {
          cancelTap()
          if (neighbors) {
            if (!pages.active()) pages.move(dx, e.timeStamp)
            pages.release(dx, e.timeStamp, e.timeStamp - start.time)
          } else swipe(dx < 0 ? 1 : -1)
        } else if (start.tap && e.timeStamp - start.time < 450 && Math.hypot(dx, dy) <= 9) {
          tap(e.clientX, e.clientY)
        }
      }}
      onPointerCancel={() => {
        pages.clear()
        live.endHold()
        cancelTap()
        touches.current.clear()
        gesture.current = null
        drag.current = null
      }}
    >
      <div className="picture-track" ref={pages.track}>
        {!ready && (
          <>
            <Underlay
              fileId={fileId}
              src={src}
              onAspect={onAspect}
              incoming={incoming?.id === fileId ? incoming.image : undefined}
            />
            <div className="picture-loader" role="status" aria-label={t('正在加载图片', 'Loading image')} />
          </>
        )}
        <img
          key={url}
          alt={name}
          draggable={false}
          className={'picture-full' + (ready ? ' ready' : '')}
          src={pictureURL}
          decoding="async"
          fetchPriority="high"
          onLoad={async ({ currentTarget: img }) => {
            if (img.naturalWidth && img.naturalHeight) onAspect?.(img.naturalWidth / img.naturalHeight)
            const cached = fit && Math.max(img.naturalWidth, img.naturalHeight) === 2048
            if (!converted && !cached)
              onOriginalSize?.({ width: img.naturalWidth, height: img.naturalHeight })
            // WebKit can resolve decode() before the very first paint of a
            // cached image. Keep the list preview mounted through that paint.
            await img.decode().catch(() => {})
            if (stage.current?.querySelector('.preview-underlay.ready')) {
              await new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done())),
              )
            }
            if (!img.isConnected) return
            scaled(cached)
            if (cached && Math.max(img.clientWidth, img.clientHeight) * window.devicePixelRatio > 2048)
              loadOriginal(true)
            onReady()
          }}
          onError={() => {
            forgetPhoto(url)
            if (!service || tried || isLivePackage(name) || (converted && size > 32 * 1024 * 1024))
              onFailure()
            else retry(true)
          }}
        />
        {originalURL && (
          <img
            className={'picture-full detail-layer' + (originalReady ? ' ready' : '')}
            aria-hidden
            alt=""
            src={originalURL}
            onError={() => forgetPhoto(src)}
            draggable={false}
            decoding="async"
            fetchPriority="high"
            onLoad={async ({ currentTarget: img }) => {
              await img.decode().catch(() => {})
              if (img.isConnected) {
                displayOriginal(true)
                onOriginalSize?.({ width: img.naturalWidth, height: img.naturalHeight })
              }
            }}
          />
        )}
        {live.layers}
        {pages.adjacent}
      </div>
    </div>
  )
}
