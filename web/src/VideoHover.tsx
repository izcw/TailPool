import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties } from 'react'

let current: (() => void) | undefined

// A pointer crossing the list should not start a download. Create a single,
// silent player after a short dwell, then explicitly release its byte stream.
export function VideoHover({ source }: { source: string }) {
  const slot = useRef<HTMLSpanElement>(null)
  const [placement, mount] = useState<{ inline: boolean; style?: CSSProperties }>()
  useEffect(() => {
    const marker = slot.current!
    const button = marker.closest<HTMLElement>('.open-item,button.transfer')
    if (!button || button.matches(':disabled')) return
    const row = button.closest<HTMLElement>('.file-row') || button
    let timer: number | undefined
    function stop() {
      clearTimeout(timer)
      if (current === stop) {
        current = undefined
        mount(undefined)
        window.removeEventListener('scroll', stop, true)
        window.removeEventListener('resize', stop)
        window.removeEventListener('blur', stop)
        document.removeEventListener('visibilitychange', stop)
        document.removeEventListener('keydown', stop, true)
        document.removeEventListener('pointerdown', stop, true)
      }
    }
    function enter(e: PointerEvent) {
      if (
        e.pointerType !== 'mouse' ||
        e.buttons ||
        !row.closest('.wide') ||
        row.closest('.selecting') ||
        document.hidden
      )
        return
      current?.()
      current = stop
      window.addEventListener('scroll', stop, true)
      window.addEventListener('resize', stop)
      window.addEventListener('blur', stop)
      document.addEventListener('visibilitychange', stop)
      document.addEventListener('keydown', stop, true)
      document.addEventListener('pointerdown', stop, true)
      timer = window.setTimeout(() => {
        if (document.querySelector('dialog[open],.popover') || !marker.isConnected || !row.matches(':hover'))
          return stop()
        if (row.closest('.grid')) return mount({ inline: true })
        const rect = row.getBoundingClientRect()
        const w = Math.max(160, Math.min(320, innerWidth * 0.33, innerHeight * 0.62))
        const h = (w * 9) / 16
        const top = rect.top > h + 24 ? rect.top - h - 6 : rect.bottom + 6
        const left = Math.max(12, Math.min(innerWidth - w - 12, rect.left + 8))
        mount({
          inline: false,
          style: { width: w, height: h, left, top: Math.max(8, Math.min(top, innerHeight - h - 8)) },
        })
      }, 280)
    }
    row.addEventListener('pointerenter', enter)
    row.addEventListener('pointerleave', stop)
    row.addEventListener('pointercancel', stop)
    return () => {
      row.removeEventListener('pointerenter', enter)
      row.removeEventListener('pointerleave', stop)
      row.removeEventListener('pointercancel', stop)
      stop()
    }
  }, [source])
  const player = placement && <SilentVideo src={source} style={placement.style} />
  return (
    <span ref={slot} aria-hidden className="hover-slot">
      {placement?.inline ? player : player && createPortal(player, document.body)}
    </span>
  )
}
function SilentVideo({ src, style }: { src: string; style?: CSSProperties }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current!
    video.defaultMuted = video.muted = true
    video.src = src
    void video.play().catch(() => {
      /* Unsupported codec: retain the poster. */
    })
    return () => {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [src])
  return (
    <video
      ref={ref}
      muted
      playsInline
      disablePictureInPicture
      loop
      tabIndex={-1}
      aria-hidden
      style={style}
      className={'hover-player ' + (style ? 'floating' : 'inline')}
      onPlaying={(e) => e.currentTarget.classList.add('playing')}
      onTimeUpdate={(e) => {
        if (e.currentTarget.currentTime >= 7) e.currentTarget.currentTime = 0
      }}
    />
  )
}
