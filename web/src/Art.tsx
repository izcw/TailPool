import { memo, useEffect, useId, useRef, useState, type Ref } from 'react'
import { Image, Play } from 'lucide-react'
import { FileIcon } from './FileIcon'
import { ext, isImage, isVideo, isLivePackage } from './model'
import type { FileItem, Machine } from './model'
import { VideoHover } from './VideoHover'
import { scheduleThumbnail } from './thumbnails'
import { useSource } from './storage'

import { FolderArt } from './FolderArt'
import type { FolderContents } from './folderContents'
export { FolderArt }

export const DeviceArt = memo(function DeviceArt({
  machine,
  wallpaper,
  ref,
}: {
  machine: Machine
  wallpaper?: string
  ref?: Ref<SVGSVGElement>
}) {
  const id = useId()
  const laptop = machine === 'mac'
  const linux = machine === 'linux' && !wallpaper
  const url = (s: string) => 'url(#' + id + s + ')'
  return (
    <svg ref={ref} aria-hidden="true" className="device-art" viewBox="0 0 108 80" fill="none">
      <defs>
        <linearGradient id={id + 'metal'}>
          <stop stopColor="#6f7480" />
          <stop offset=".14" stopColor="#b3b7bf" />
          <stop offset=".5" stopColor="#eceef2" />
          <stop offset=".78" stopColor="#b7bbc4" />
          <stop offset="1" stopColor="#737a86" />
        </linearGradient>
        <linearGradient id={id + 'edge'} x2="0" y2="1">
          <stop stopColor="#666d7b" />
          <stop offset=".55" stopColor="#d1d4d9" />
          <stop offset="1" stopColor="#91949e" />
        </linearGradient>
        <linearGradient id={id + 'case'} x2="1" y2=".9">
          <stop stopColor="#888e98" />
          <stop offset=".5" stopColor="#555965" />
          <stop offset="1" stopColor="#2a2e37" />
        </linearGradient>
        <linearGradient id={id + 'sky'} x1="0" y1=".2" x2=".7" y2="1">
          <stop stopColor={laptop ? '#7659da' : '#c3ecff'} />
          <stop offset=".48" stopColor={laptop ? '#fb8c9c' : '#5cb3ff'} />
          <stop offset="1" stopColor={laptop ? '#ffcc94' : '#1357cc'} />
        </linearGradient>
        <linearGradient id={id + 'ribbon'} x1=".45" x2=".64" y2="1">
          <stop stopColor="#b2f7ff" />
          <stop offset=".3" stopColor="#2cafff" />
          <stop offset=".6" stopColor="#145bff" />
          <stop offset="1" stopColor="#001170" />
        </linearGradient>
        <linearGradient id={id + 'wave'} x1=".1" y1=".15" x2=".6" y2=".88">
          <stop stopColor="#96ecff" />
          <stop offset=".42" stopColor="#267fff" />
          <stop offset=".86" stopColor="#1630bf" />
          <stop offset="1" stopColor="#141979" />
        </linearGradient>
        <linearGradient id={id + 'ridge'} x1="0" x2="1" y2=".3">
          <stop stopColor="#6532d4" />
          <stop offset=".53" stopColor="#bd4cf3" />
          <stop offset="1" stopColor="#ff88b1" />
        </linearGradient>
        <linearGradient id={id + 'hills'} x1="0" y1=".25" x2=".95" y2=".4">
          <stop stopColor="#392288" />
          <stop offset=".65" stopColor="#7339d4" />
          <stop offset="1" stopColor="#39317a" />
        </linearGradient>
      </defs>
      {machine === 'nas' ? (
        <g>
          <rect x="12" y="8" width="84" height="64" rx="6.4" fill={url('case')} stroke="#565b66" />
          {[0, 1, 2, 3].map((n) => (
            <g key={n} transform={'translate(' + (16 + 16 * n) + ' 12)'}>
              <rect width="14.4" height="56" rx="2" fill="#242832" />
              <rect x="2" y="9" width="10.4" height="36" rx="1.5" fill={url('case')} />
              <rect x="4" y="4" width="6" height="1.7" rx=".7" fill="#7b838d" />
              <circle cx="7.2" cy="50" r="1.7" fill="#848996" />
            </g>
          ))}
          {[0, 1, 2, 3].map((k) => (
            <circle key={k} cx="88" cy={18 + k * 6} r="1.4" fill="#b7bcc8" />
          ))}
          <circle cx="88" cy="51" r="3.3" stroke="#a8afbd" strokeWidth="1.2" />
          <rect x="84" y="59" width="8" height="3.8" rx="1.2" fill="#10131b" />
        </g>
      ) : linux ? (
        <g>
          {[0, 1, 2].map((n) => (
            <g key={n} transform={'translate(9 ' + (8 + n * 22) + ')'}>
              <rect width="90" height="20" rx="4" fill="#292d35" />
              <rect
                x=".5"
                y=".25"
                width="89"
                height="17.5"
                rx="3.7"
                fill={url('case')}
                stroke="#22262e"
                strokeWidth=".8"
              />
              <rect x="6" y="4" width="54" height="10" rx="2.3" fill="#222733" />
              {Array.from({ length: 12 }, (_, i) => (
                <path key={i} d={'M' + (10 + i * 4) + ' 6v6'} stroke="#515663" strokeWidth="1.8" />
              ))}
              <circle cx="80" cy="9" r="2.1" fill="#93f4ae" />
              <circle cx="71" cy="9" r="2.1" fill="#a3abba" />
            </g>
          ))}
        </g>
      ) : machine === 'mini' ? (
        <g>
          <rect x="10" y="19" width="88" height="46" rx="12" fill={url('metal')} />
          <rect x="10" y="12" width="88" height="34" rx="12" fill="#d8dae0" />
          <rect x="18" y="52" width="14" height="3" rx="1" fill="#414754" />
          <circle cx="86" cy="54" r="1.9" fill="white" />
        </g>
      ) : (
        <>
          {!laptop && (
            <>
              <path d="M45 57h18l2 14H43Z" fill={url('edge')} />
              <rect x="30" y="70" width="48" height="4" rx="2" fill={url('metal')} />
            </>
          )}
          <g transform={laptop ? 'translate(10 8)' : 'translate(5 4)'}>
            <rect
              width={laptop ? 88 : 98}
              height={laptop ? 58 : 56}
              rx="5.2"
              fill="#12151a"
              stroke="#6f7580"
              strokeWidth="1.3"
            />
            <svg
              x="3"
              y="3"
              width={laptop ? 82 : 92}
              height={laptop ? 52 : 50}
              viewBox="0 0 100 60"
              preserveAspectRatio="none"
              style={{ borderRadius: 2, overflow: 'hidden' }}
            >
              <rect width="100" height="60" fill={url('sky')} />
              {laptop ? (
                <>
                  <circle cx="67" cy="22" r="9.6" fill="#ffebbd" />
                  <path d="M0 37Q25 18 49 29C67 37 83 10 101 16V61H0Z" fill="#f67d99" />
                  <path d="M0 14C23 12 31 41 54 29C72 18 80 23 100 30V61H0Z" fill={url('ridge')} />
                  <path d="M0 33C18 27 28 52 50 46C71 39 86 19 100 31V61H0Z" fill={url('hills')} />
                  <path d="M0 46C15 34 40 54 68 44Q87 39 100 48V61H0Z" fill="#502590" opacity=".62" />
                </>
              ) : (
                <>
                  {[0, 1, 2].map((n) => (
                    <path
                      key={n}
                      transform={'translate(' + n * 9 + ' ' + n * 6 + ')'}
                      d="M0 61C33 54 34 -4 65 5C82 10 83 24 104 27V61Z"
                      fill={url('ribbon')}
                      stroke="#b2deff"
                      strokeWidth=".9"
                    />
                  ))}
                  <path
                    d="M0 14C29 9 25 41 51 38C75 35 66 1 105 26C78 18 86 51 87 61H0Z"
                    fill={url('wave')}
                  />
                  <path d="M0 28C38 5 49 82 101 33V61H0Z" fill={url('ribbon')} />
                </>
              )}
            </svg>
            {wallpaper && (
              <>
                <clipPath id={id + 'screen'}>
                  <rect x="3" y="3" width={laptop ? 82 : 92} height={laptop ? 52 : 50} rx="2.2" />
                </clipPath>
                <image
                  className="device-wallpaper"
                  href={wallpaper}
                  x="3"
                  y="3"
                  width={laptop ? 82 : 92}
                  height={laptop ? 52 : 50}
                  preserveAspectRatio="xMidYMid slice"
                  clipPath={url('screen')}
                />
              </>
            )}
            {laptop && <rect x="38" y="1" width="12" height="4.8" rx="1.6" fill="#181820" />}
          </g>
          {laptop && (
            <>
              <path d="M1 65H107Q106 71 99 71H9Q2 71 1 65Z" fill={url('metal')} />
              <path d="M45 65H63Q63 67.5 61 67.5H47Q45 67.5 45 65" fill="#9094a0" />
            </>
          )}
        </>
      )}
    </svg>
  )
})

// A video thumbnail is a JPEG sent by the sharing computer. Do not create
// a <video> per row: browsers can otherwise fetch megabytes of original data.
function Thumbnail({
  live,
  src,
  video,
  original,
  motion,
}: {
  src: string
  video: boolean
  live?: boolean
  original?: string
  motion?: string
}) {
  const [fallback, set] = useState(false)
  const [failed, fail] = useState(false)
  const ref = useRef<HTMLImageElement>(null)
  const queued = !fallback && !failed && src.startsWith('/api/')
  useEffect(() => {
    if (queued && ref.current) return scheduleThumbnail(ref.current, src)
  }, [src, queued])
  return (
    <span className={'thumbnail' + (video ? ' video' : '') + (failed ? ' missing' : '')}>
      {!failed && (
        <img
          alt=""
          draggable={false}
          ref={ref}
          src={queued ? undefined : fallback ? original : src}
          data-thumb={queued ? src : undefined}
          decoding="async"
          fetchPriority="low"
          loading={queued ? 'eager' : 'lazy'}
          onError={() => {
            if (original && !fallback) set(true)
            else fail(true)
          }}
        />
      )}
      {video ? <Play aria-hidden fill="white" /> : <Image aria-hidden />}
      {live && !failed && <i className="live-mark" aria-label="Live Photo" role="img" />}
      {motion && <VideoHover source={motion} />}
    </span>
  )
}
export function FileArt({ item, folderContents }: { item: FileItem; folderContents?: FolderContents }) {
  const image = isImage(item)
  const video = isVideo(item)
  const source = useSource(image || video ? item : undefined)
  const suffix = ext(item.name)
  if (item.folder) return <FolderArt badge={item.badge} folder={item} source={folderContents} />
  if ((image && source) || (video && item.remote)) {
    const thumb = item.remote ? source + '&thumb=1' : source
    // Browser-native fallback only for small formats not decoded by the server.
    const original =
      image && item.remote && suffix === 'avif' && (item.size || 0) <= 8 << 20 ? source : undefined
    return (
      <Thumbnail
        key={thumb}
        src={thumb}
        video={video}
        live={item.live || isLivePackage(item.name)}
        motion={video && !source.includes('saved-thumbnail?') ? source : undefined}
        original={thumb.includes('recorded=') || thumb.includes('saved-thumbnail?') ? undefined : original}
      />
    )
  }
  if (video && source)
    return (
      <span className="thumbnail video">
        <Play aria-hidden fill="white" />
        <VideoHover source={source} />
      </span>
    )
  return <FileIcon suffix={suffix} />
}
