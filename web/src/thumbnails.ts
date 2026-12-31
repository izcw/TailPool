// Keep HTTP/1 connections free for the file the user actually opened.
// The server may have to decode a multi-megapixel original per thumbnail.
const queue = new Set<() => void>()
let running = 0
function drain() {
  while (running < 2 && queue.size) {
    const start = queue.values().next().value!
    queue.delete(start)
    start()
  }
}
// Only the standalone preview uses a local video source. Seek once, without
// playback, and release the decoder as soon as the thumbnail is captured.
function localPoster(image: HTMLImageElement, src: string, finish: () => void) {
  const movie = document.createElement('video')
  const timeout = window.setTimeout(finish, 6500)
  movie.muted = true
  movie.playsInline = true
  movie.preload = 'auto'
  movie.onerror = finish
  const capture = () => {
    const { videoWidth: w, videoHeight: h } = movie
    if (!w || !h) return finish()
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 192 / Math.max(w, h))
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    try {
      const ctx = canvas.getContext('2d')
      if (!ctx) return finish()
      ctx.drawImage(movie, 0, 0, canvas.width, canvas.height)
      image.src = canvas.toDataURL('image/jpeg', 0.84)
    } catch {
      finish()
    }
  }
  // Sample assets on a static server may not support byte ranges.
  // Use the first decoded frame without seeking in that case.
  if (src.startsWith('blob:') || src.startsWith('data:')) {
    movie.onloadedmetadata = () => {
      if (!Number.isFinite(movie.duration) || movie.duration <= 0) return finish()
      movie.currentTime = Math.min(0.45, movie.duration * 0.12)
    }
    movie.onseeked = capture
  } else movie.onloadeddata = capture
  movie.src = src
  movie.load()
  return () => {
    clearTimeout(timeout)
    movie.onerror = movie.onloadeddata = movie.onloadedmetadata = movie.onseeked = null
    movie.removeAttribute('src')
    movie.load()
  }
}

// One observer per scrollport, even for a folder with thousands of files.
// Enqueue only near the viewport and remove skipped tiles from the queue.
type ThumbnailObserver = {
  observer: IntersectionObserver
  callbacks: Map<Element, (visible: boolean) => void>
}
const observers = new Map<Element | null, ThumbnailObserver>()
function watchThumbnail(image: HTMLImageElement, visible: (value: boolean) => void) {
  if (!window.IntersectionObserver) {
    visible(true)
    return
  }
  const root = image.closest('.browse-scroll')
  let group = observers.get(root)
  if (!group) {
    const callbacks = new Map<Element, (visible: boolean) => void>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) callbacks.get(entry.target)?.(entry.isIntersecting)
      },
      { root, rootMargin: '180px 0px' },
    )
    group = { observer, callbacks }
    observers.set(root, group)
  }
  const { observer, callbacks } = group
  callbacks.set(image, visible)
  observer.observe(image)
  return () => {
    if (callbacks.get(image) !== visible) return
    observer.unobserve(image)
    callbacks.delete(image)
    if (!callbacks.size) {
      observer.disconnect()
      observers.delete(root)
    }
  }
}

export function scheduleThumbnail(image: HTMLImageElement, src: string, localMovie = false) {
  let release: (() => void) | undefined
  let stop: (() => void) | undefined
  let started = false
  let done = false
  const start = () => {
    if (done || started) return
    stop?.()
    started = true
    running++
    image.addEventListener('load', finish)
    image.addEventListener('error', finish)
    if (localMovie) release = localPoster(image, src, finish)
    else image.src = src
  }
  const finish = () => {
    if (done) return
    done = true
    release?.()
    image.removeEventListener('load', finish)
    image.removeEventListener('error', finish)
    queue.delete(start)
    if (started) running--
    queueMicrotask(drain)
  }
  stop = watchThumbnail(image, (visible) => {
    if (done || started) return
    if (!visible) {
      queue.delete(start)
      return
    }
    queue.add(start)
    drain()
  })
  return () => {
    stop?.()
    const cancel = !done && started
    finish()
    if (cancel) image.removeAttribute('src')
  }
}
