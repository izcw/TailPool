export const fitPhoto = { x: 0, y: 0, zoom: 1 }
export const maxZoom = 6
export type PhotoView = typeof fitPhoto
export type PhotoFrame = { width: number; height: number; ratio: number }
type Point = { x: number; y: number }

export function clampZoom(zoom: number) {
  // Avoid leaving an invisible residual zoom after equal opposite scrolls.
  if (zoom < 1 + 1e-8) return 1
  return zoom > maxZoom - 1e-8 ? maxZoom : zoom
}

// The image uses object-fit: contain. A letterboxed axis can only pan
// once the scaled pixels fill that axis, even after a quarter turn.
export function placePhoto(
  { width, height, ratio }: PhotoFrame,
  zoom: number,
  x: number,
  y: number,
): PhotoView {
  if (zoom <= 1) return fitPhoto
  const limitX = Math.max(0, (Math.min(width, height * ratio) * zoom - width) / 2)
  const limitY = Math.max(0, (Math.min(height, width / ratio) * zoom - height) / 2)
  return { zoom, x: Math.max(-limitX, Math.min(limitX, x)), y: Math.max(-limitY, Math.min(limitY, y)) }
}

// Coordinates are relative to the viewport center. Keep the pixel under
// the mouse (or between two fingers) fixed as the magnification changes.
export function zoomAt(frame: PhotoFrame, from: PhotoView, zoom: number, anchor: Point, target = anchor) {
  const scale = clampZoom(zoom)
  const factor = scale / from.zoom
  return placePhoto(
    frame,
    scale,
    target.x - (anchor.x - from.x) * factor,
    target.y - (anchor.y - from.y) * factor,
  )
}

// A typical 100px mouse notch is a 20% change. Exponential scaling also
// handles the small, high-frequency deltas from precision trackpads.
export function wheelFactor(delta: number, mode: number, height: number) {
  const pixels = delta * (mode === 1 ? 32 : mode === 2 ? height : 1)
  return 1.2 ** (-Math.max(-240, Math.min(240, pixels)) / 100)
}
