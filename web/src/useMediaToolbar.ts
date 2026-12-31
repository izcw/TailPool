import { useLayoutEffect, useState } from 'react'

const idleMs = 2000
const hasMouse = () => matchMedia('(hover: hover) and (pointer: fine)').matches

// Only mouse activity inside the actual viewer should reveal controls.
// Ignore dialog backdrop events and synthetic mouse events after a touch.
export function useMediaToolbar(active: 'image' | 'video' | 'file' | undefined) {
  const [hidden, setHidden] = useState(() => active === 'image' && hasMouse())
  useLayoutEffect(() => {
    if (!active) {
      setHidden(false)
      return
    }
    const frame = document.querySelector<HTMLElement>(
      'dialog:is(.media-overlay, .file-view)[open] .sheet-inner',
    )
    if (!frame) return
    let timer: number | undefined
    if (active === 'video') {
      // Leave native playback and scrubbing gestures untouched. The overlay
      // recedes during playback and comes back with the next touch or pause.
      const player = frame
      const events = ['playing', 'pause', 'ended', 'emptied', 'error', 'pointerdown', 'keydown'] as const
      function show() {
        window.clearTimeout(timer)
        setHidden(false)
        const video = player.querySelector('video')
        if (video && !video.paused && !video.ended && !video.error) timer = window.setTimeout(hide, idleMs)
      }
      show()
      for (const event of events) player.addEventListener(event, show, true)
      return () => {
        window.clearTimeout(timer)
        for (const event of events) player.removeEventListener(event, show, true)
      }
    }
    setHidden(active === 'image' && hasMouse())
    function hide() {
      window.clearTimeout(timer)
      setHidden(true)
    }
    function reveal() {
      window.clearTimeout(timer)
      setHidden(false)
      timer = window.setTimeout(hide, idleMs)
    }
    function pointer(e: PointerEvent) {
      window.clearTimeout(timer)
      if (e.pointerType !== 'mouse' || !hasMouse()) return
      // Keep the Live Photo play and sound controls reachable between clicks.
      if (e.buttons || (e.target instanceof Element && e.target.closest('.live-controls'))) setHidden(false)
      else reveal()
    }
    function leave(e: PointerEvent) {
      if (e.pointerType === 'mouse' && hasMouse()) hide()
    }
    if (active === 'file' && hasMouse()) reveal()
    frame.addEventListener('pointermove', pointer, true)
    frame.addEventListener('pointerdown', pointer, true)
    frame.addEventListener('pointerup', pointer, true)
    frame.addEventListener('pointerleave', leave)
    frame.addEventListener('wheel', reveal, { capture: true, passive: true })
    window.addEventListener('keydown', reveal, true)
    return () => {
      window.clearTimeout(timer)
      frame.removeEventListener('pointermove', pointer, true)
      frame.removeEventListener('pointerdown', pointer, true)
      frame.removeEventListener('pointerup', pointer, true)
      frame.removeEventListener('pointerleave', leave)
      frame.removeEventListener('wheel', reveal, true)
      window.removeEventListener('keydown', reveal, true)
    }
  }, [active])
  return { hidden: !!active && hidden, toggle: () => setHidden((value) => !value) }
}
