import { useLayoutEffect, useRef } from 'react'

// Measure the current file again on exit. The user may have paged to a
// different image, resized the window or expanded the desktop viewer.
function visibleArt(id: string) {
  const art = document.querySelector<HTMLElement>(`[data-preview-origin="${CSS.escape(id)}"]`)
  if (!art || getComputedStyle(art).visibility !== 'visible') return
  const area = art.closest('.browse-scroll')?.getBoundingClientRect()
  const box = (art.querySelector('.thumbnail,.paper') ?? art).getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  if (
    !box.width ||
    !box.height ||
    x < 0 ||
    x > innerWidth ||
    y < 0 ||
    y > innerHeight ||
    (area && (x < area.left || x > area.right || y < area.top || y > area.bottom))
  )
    return
  return { art, box, x, y }
}

function fileMotion(dialog: HTMLDialogElement, id: string, leaving: boolean) {
  if (!dialog.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const origin = visibleArt(id)
  const frame = dialog.getBoundingClientRect()
  if (!frame.width || !frame.height) return
  const timing: KeyframeAnimationOptions = {
    id: leaving ? 'preview-close' : 'preview-open',
    duration: origin ? (leaving ? 245 : 330) : 140,
    direction: leaving ? 'reverse' : 'normal',
    easing: leaving ? 'cubic-bezier(.45,0,.7,1)' : 'cubic-bezier(.2,.67,.32,1)',
    fill: 'both',
  }
  const frames: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }]
  let cover: HTMLElement | undefined
  const layers: Animation[] = []
  if (origin) {
    const { x, y, box, art } = origin
    const dx = x - (frame.left + frame.width / 2)
    const dy = y - (frame.top + frame.height / 2)
    // Uniform scale keeps photos and text undistorted. Crop the extra
    // space so the initial silhouette fits the file icon exactly.
    const scale = Math.max(box.width / frame.width, box.height / frame.height)
    const top = Math.max(0, (frame.height - box.height / scale) / 2)
    const side = Math.max(0, (frame.width - box.width / scale) / 2)
    frames[0] = {
      transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`,
      clipPath: `inset(${top}px ${side}px round ${5 / scale}px)`,
    }
    frames[1] = {
      transform: 'translate3d(0,0,0) scale(1)',
      clipPath: 'inset(-100px -100px round 0px)',
    }
    // Paint the same cropped thumbnail through the first part of the
    // expansion. Drawing the decoded pixels avoids a second image request.
    let zoom = 1
    const paper = art.querySelector('.paper')
    const img = art.querySelector<HTMLImageElement>('.thumbnail img')
    if (img?.complete && img.naturalWidth && img.naturalHeight) {
      const canvas = document.createElement('canvas')
      const factor = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight))
      canvas.width = Math.max(1, Math.round(img.naturalWidth * factor))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * factor))
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        // The list uses cover while the viewer uses contain. Match the
        // cropped pixels at both ends, even on a tall phone with a wide photo.
        const crop = Math.max(box.width / canvas.width, box.height / canvas.height)
        const fit = Math.min(frame.width / canvas.width, frame.height / canvas.height)
        zoom = crop / (fit * scale)
        cover = canvas
      }
    } else if (paper) {
      cover = document.createElement('div')
      cover.append(paper.cloneNode(true))
    }
    if (cover) {
      cover.className = 'preview-origin'
      cover.setAttribute('aria-hidden', 'true')
      dialog.append(cover)
      art.dataset.previewing = ''
      // Bring in the controls after the file has started expanding.
      // Use the same timeline for the reverse trip, including an early close.
      const inner = dialog.querySelector('.sheet-inner')
      if (inner)
        layers.push(
          inner.animate(
            [
              { opacity: 0 },
              { opacity: 0, offset: paper ? 0.09 : 0.49 },
              { opacity: 1, offset: paper ? 0.34 : 0.77 },
              { opacity: 1 },
            ],
            {
              ...timing,
              id: 'preview-content',
            },
          ),
        )
      layers.push(
        cover.animate(
          [
            { transform: `scale(${zoom})`, opacity: 1 },
            { transform: 'scale(1)', opacity: 1, offset: paper ? 0.12 : 0.77 },
            { transform: 'scale(1)', opacity: 0, offset: paper ? 0.54 : 0.94 },
            { transform: 'scale(1)', opacity: 0 },
          ],
          { ...timing, id: 'preview-cover' },
        ),
      )
    }
  }
  dialog.dataset.motion = leaving ? 'closing' : 'opening'
  const animation = dialog.animate(frames, timing)
  return {
    animation,
    reverse() {
      animation.reverse()
      for (const layer of layers) layer.reverse()
    },
    dispose() {
      animation.cancel()
      for (const layer of layers) layer.cancel()
      cover?.remove()
      if (origin && cover) delete origin.art.dataset.previewing
      delete dialog.dataset.motion
    },
  }
}

export function usePreviewMotion(id: string, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null)
  const initial = useRef(id)
  const current = useRef<ReturnType<typeof fileMotion>>(undefined)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const entering = fileMotion(dialog, initial.current, false)
    current.current = entering
    if (entering)
      entering.animation.onfinish = () => {
        if (current.current !== entering) return
        entering.dispose()
        current.current = undefined
      }
    return () => {
      current.current?.dispose()
      current.current = undefined
    }
  }, [])
  function close() {
    const dialog = ref.current
    if (!dialog?.open || dialog.dataset.motion === 'closing') return
    const entering = current.current
    if (entering && initial.current === id && entering.animation.playState === 'running') {
      // A quick second tap reverses from the frame already on screen.
      dialog.dataset.motion = 'closing'
      entering.animation.onfinish = () => {
        if (current.current === entering) onClose()
      }
      entering.reverse()
      return
    }
    entering?.dispose()
    const exiting = fileMotion(dialog, id, true)
    current.current = exiting
    if (!exiting) return onClose()
    exiting.animation.onfinish = () => {
      if (current.current === exiting) onClose()
    }
  }
  return { ref, close }
}
