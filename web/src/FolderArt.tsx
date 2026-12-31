import { useId, useEffect, useState, useRef, type RefObject, type CSSProperties } from 'react'
import { ArrowDown, FileText, Film, Image, LayoutGrid, Music2, Archive } from 'lucide-react'
import type { FileItem, Badge } from './model'
import { ext, isImage, isVideo } from './model'
import { useSource } from './storage'
import { scheduleThumbnail } from './thumbnails'
import { fileColor } from './FileIcon'
import { useFolderFiles, type FolderContents } from './folderContents'

const symbols = {
  docs: FileText,
  photos: Image,
  film: Film,
  apps: LayoutGrid,
  download: ArrowDown,
  music: Music2,
  archive: Archive,
}

// The offset shoulders leave the back visible above the frosted pocket.
// Share a path between each clipping contour and its polished edge.
const back =
  'M0 21Q0 12 9 12H50C57 12 59 10 63 6C67 1.5 69 0 75 0H111Q120 0 120 9V87Q120 96 111 96H9Q0 96 0 87Z'
const front =
  'M0 9Q0 0 9 0H36C42 0 44 2 48 6C51 9.5 53 11 59 11H111Q120 11 120 20V61Q120 70 111 70H9Q0 70 0 61Z'

const frostMask = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 70" preserveAspectRatio="none"><path d="${front}"/></svg>`,
)}")`

// A masked backdrop-filter inside a perspective transform is unreliable
// across compositors. Diffuse the same satin and the already-loaded image
// inside the cover instead, without a second request or reading pixels.
function FolderPicture({
  file,
  reflection,
}: {
  file: FileItem
  reflection?: RefObject<HTMLCanvasElement | null>
}) {
  const source = useSource(file)
  const img = useRef<HTMLImageElement>(null)
  const [loaded, ready] = useState(false)
  const video = isVideo(file)
  useEffect(() => {
    if (!img.current || !source) return
    // Shared media always uses the small server JPEG, including on touch.
    if (file.remote) return scheduleThumbnail(img.current, file.remote + '&thumb=1')
    if (video) return scheduleThumbnail(img.current, source, true)
  }, [file.remote, video, source])
  useEffect(() => {
    // A new sort can promote an already loaded image to the front.
    const canvas = reflection?.current
    if (loaded && canvas && img.current) {
      canvas.getContext('2d')?.drawImage(img.current, 0, 0, canvas.width, canvas.height)
    }
  }, [loaded, reflection])
  if (!source) return null
  return (
    <img
      ref={img}
      src={file.remote || video ? undefined : source}
      alt=""
      draggable={false}
      decoding="async"
      loading={file.remote || video ? 'eager' : 'lazy'}
      fetchPriority="low"
      className={'leaf-photo' + (video ? ' leaf-poster' : '') + (loaded ? ' ready' : '')}
      onLoad={() => ready(true)}
      onError={() => ready(false)}
    />
  )
}

function showPicture(file: FileItem) {
  return isImage(file) || isVideo(file)
}

export function FolderArt({
  badge,
  folder,
  source,
}: {
  badge?: Badge
  folder?: FileItem
  source?: FolderContents
}) {
  const icon = useRef<HTMLSpanElement>(null)
  const reflection = useRef<HTMLCanvasElement>(null)
  const files = useFolderFiles(icon, source, folder?.id, folder?.changed)
  const id = useId()
  const Symbol = badge && symbols[badge]
  return (
    <span className="folder-art" ref={icon} data-badge={badge} data-files={files.length} aria-hidden="true">
      <svg width="0" height="0" aria-hidden="true">
        <defs>
          <clipPath id={id + 'rear'} clipPathUnits="objectBoundingBox">
            <path d={back} transform="scale(.008333333333 .010416666667)" />
          </clipPath>
          <linearGradient id={id + 'rim'} x1=".2" y1="0" x2=".56" y2="1">
            <stop stopColor="white" stopOpacity=".97" />
            <stop offset=".48" stopColor="white" stopOpacity=".46" />
            <stop offset="1" stopColor="#3694d5" stopOpacity=".18" />
          </linearGradient>
        </defs>
      </svg>
      <span className="folder-back" style={{ clipPath: 'url(#' + id + 'rear)' }}>
        <span className="folder-satin" />
        <svg viewBox="0 0 120 96" preserveAspectRatio="none">
          <path d={back} stroke={'url(#' + id + 'rim)'} fill="none" strokeWidth="1.6" />
        </svg>
      </span>
      {files.length > 0 && (
        <span className={'folder-stack' + (files.some(showPicture) ? ' with-photos' : '')}>
          {files.map((file, i) => {
            const suffix = ext(file.name)
            const position = ['front', 'middle', 'back'][i]
            const label = /^[a-z0-9+]{1,6}$/.test(suffix) ? suffix.toUpperCase() : 'FILE'
            return (
              <span
                className={'folder-leaf leaf-' + position + (isVideo(file) ? ' video-leaf' : '')}
                data-file={file.name}
                style={{ '--ink-file': fileColor(suffix) } as CSSProperties}
                key={file.id + ':' + file.changed}
              >
                <span className="leaf-type">{label}</span>
                {showPicture(file) && (
                  <FolderPicture file={file} reflection={i === 0 ? reflection : undefined} />
                )}
              </span>
            )
          })}
        </span>
      )}
      <span className="folder-hinge">
        <span className="folder-cover">
          <span className="folder-glass" style={{ WebkitMaskImage: frostMask, maskImage: frostMask }}>
            <span className="folder-diffuser">
              <span className="folder-satin" />
              {files.length > 0 && (
                <span className="folder-reflection">
                  {showPicture(files[0]) && (
                    <canvas
                      key={files[0].id + ':' + files[0].changed}
                      width="16"
                      height="12"
                      ref={reflection}
                    />
                  )}
                </span>
              )}
            </span>
          </span>
          <svg className="folder-rim" viewBox="0 0 120 70" preserveAspectRatio="none">
            <path d={front} stroke={'url(#' + id + 'rim)'} fill="none" strokeWidth="1.18" />
          </svg>
          {Symbol && <Symbol className="folder-mark" strokeWidth={1.7} />}
        </span>
      </span>
    </span>
  )
}
