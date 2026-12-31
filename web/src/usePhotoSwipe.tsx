import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { FileItem } from './model'
import { useSource } from './storage'

type Side = -1 | 1
export type Handoff = { id: string; image: HTMLCanvasElement }
export type PhotoNeighbors = {
  previous?: FileItem
  next?: FileItem
  handoff: RefObject<Handoff | null>
}

export function listedPhoto(src: string) {
  return Array.from(document.querySelectorAll<HTMLImageElement>('img[data-thumb]')).find(
    (node) => node.dataset.thumb === src + '&thumb=1',
  )
}

// Draw only the neighbour being revealed. On a remote device use the
// existing grid thumbnail, never two additional full-resolution downloads.
function Neighbor({ item, side }: { item: FileItem; side: Side }) {
  const src = useSource(item)
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    if (!src) return
    const canvas = ref.current!
    const listed = item.remote && listedPhoto(src)
    const cached = listed && listed.naturalWidth ? listed : undefined
    const image = cached || new Image()
    function draw() {
      if (!image.naturalWidth || !image.naturalHeight) return
      const scale = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
      canvas.classList.add('ready')
    }
    if (cached) return draw()
    image.decoding = 'async'
    image.onload = draw
    image.onerror = () => canvas.classList.add('failed')
    image.src = item.remote ? src + '&thumb=1' : src
    return () => {
      image.onload = image.onerror = null
      image.removeAttribute('src')
    }
  }, [src, item.remote])
  return (
    <div className="photo-neighbor" aria-hidden style={{ left: side * 100 + '%' }}>
      <canvas ref={ref} />
      <span className="picture-loader" />
      <span className="neighbor-name">{item.name}</span>
    </div>
  )
}

type Slide = {
  width: number
  side: Side
  last: number
  time: number
  velocity: number
  offset: number
}

// One compositor transform moves both images. The active file, its caption
// and its action targets only change after release, never during a drag.
export function usePhotoSwipe(
  neighbors: PhotoNeighbors | undefined,
  step: (by: number) => void,
  zoom: number,
  rotation: number,
) {
  const track = useRef<HTMLDivElement>(null)
  const slide = useRef<Slide | null>(null)
  const settling = useRef<Animation | null>(null)
  const [side, show] = useState<Side>()
  const neighbor = (at: Side) => (at === 1 ? neighbors?.next : neighbors?.previous)

  function clear() {
    settling.current?.cancel()
    settling.current = null
    slide.current = null
    track.current?.style.removeProperty('transform')
    show(undefined)
  }

  useLayoutEffect(() => {
    clear()
    return () => {
      settling.current?.cancel()
    }
  }, [zoom, rotation, !!neighbors])

  function move(dx: number, time: number) {
    const el = track.current
    if (!neighbors || !el || settling.current || zoom !== 1) return
    const direction = dx < 0 ? 1 : -1
    let s = slide.current
    if (!s) {
      s = { width: el.clientWidth, side: direction, last: dx, time, velocity: 0, offset: 0 }
      slide.current = s
      show(direction)
    }
    if (s.side !== direction) {
      s.side = direction
      show(direction)
    }
    if (time > s.time) {
      const delta = time - s.time
      s.velocity = delta > 120 ? 0 : (dx - s.last) / Math.max(delta, 8)
      s.time = time
      s.last = dx
    }
    s.offset = neighbor(direction)
      ? Math.sign(dx) * Math.min(Math.abs(dx), s.width)
      : Math.sign(dx) * 42 * (1 - Math.exp(-Math.abs(dx) / 155))
    el.style.transform = `translate3d(${s.offset}px,0,0)`
  }

  function release(dx: number, time: number, duration: number) {
    const el = track.current
    const s = slide.current
    if (!el || !s || !neighbors) return
    slide.current = null
    const file = neighbor(s.side)
    const distance = -s.side * dx
    const speed = time - s.time < 90 ? -s.side * s.velocity : 0
    const flick = distance >= 34 && (speed > 0.6 || (duration < 150 && distance > 56))
    const turn = file && speed > -0.55 && (distance >= Math.min(130, s.width * 0.24) || flick)
    const x = turn ? -s.side * s.width : 0
    const finish = () => {
      if (!turn || !file) return clear()
      const image = el!.querySelector<HTMLCanvasElement>('.photo-neighbor canvas.ready')
      if (image) neighbors!.handoff.current = { id: file.id, image }
      step(s.side)
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !el.animate) {
      finish()
      return
    }
    const animation = el.animate(
      [{ transform: el.style.transform }, { transform: `translate3d(${x}px,0,0)` }],
      { duration: turn ? 185 : 160, easing: 'cubic-bezier(.2,.72,.26,1)', fill: 'forwards' },
    )
    settling.current = animation
    animation.onfinish = () => {
      if (settling.current === animation) finish()
    }
  }

  const item = side && neighbor(side)
  return {
    track,
    move,
    release,
    clear,
    busy: () => !!settling.current,
    active: () => !!slide.current,
    adjacent: side && item && <Neighbor key={item.id} side={side} item={item} />,
  }
}
