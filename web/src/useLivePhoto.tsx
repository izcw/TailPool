import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Pause, Volume2, VolumeX } from 'lucide-react'
import { useT } from './controls'
import { GlassTools } from './GlassUI'
import { GlassButtonGroupItem } from '@/components/liquid-glass/glass-button-group'
import { motionRequest } from './live/api'
import { maxSeconds } from './livePhotoPair'

type ClipInfo = { version: string; codec: string; duration: number; embedded: boolean }
type Playback = 'still' | 'waiting' | 'sampling' | 'video' | 'frames' | 'failed'

// Optional, reduced-size JPEGs only when the browser cannot play the codec.
// Reject anything outside the server's limits before allocating image URLs.
async function readFrames(response: Response) {
  if (response.status !== 200 || !response.body) throw Error('No preview')
  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 8 << 20) {
      await reader.cancel()
      throw Error('Preview too large')
    }
    chunks.push(value)
  }
  const data = await new Blob(chunks).arrayBuffer()
  const view = new DataView(data)
  const frames: Blob[] = []
  let cursor = 0
  while (cursor < data.byteLength) {
    const n = view.getUint32(cursor)
    cursor += 4
    if (n < 3 || n > data.byteLength - cursor || frames.length >= 60 || view.getUint16(cursor) !== 0xffd8)
      throw Error('Invalid frame')
    frames.push(new Blob([data.slice(cursor, cursor + n)], { type: 'image/jpeg' }))
    cursor += n
  }
  if (frames.length < 2) throw Error('Missing frames')
  return frames
}

export function useLivePhoto(ready: boolean, endpoint?: string, localMovie?: string, hidden = false) {
  const t = useT()
  const [info, describe] = useState<ClipInfo | null>()
  const [mode, setMode] = useState<Playback>('still')
  const [muted, mute] = useState(true)
  const [frame, present] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const timer = useRef(0)
  const hold = useRef(0)
  const held = useRef(false)
  const active = useRef(false)
  const loading = useRef<AbortController | null>(null)
  const frames = useRef<string[]>([])
  const source = endpoint && info ? endpoint + '&version=' + encodeURIComponent(info.version) : undefined
  const url = source ? source + '&mode=video' : localMovie
  const fallback = useRef(false)
  const available = ready && !hidden && !!url
  const waiting = mode === 'waiting' || mode === 'sampling'
  const playing = mode === 'video' || mode === 'frames' || waiting
  useEffect(() => {
    if (!ready || !endpoint || info !== undefined) return
    const ctrl = new AbortController()
    const timeout = window.setTimeout(() => ctrl.abort(), 12000)
    void motionRequest(endpoint, ctrl.signal)
      .then(async (res) => {
        if (res.status === 204 && !ctrl.signal.aborted) describe(null)
        if (res.status !== 200) return
        const value: ClipInfo = await res.json()
        if (
          !ctrl.signal.aborted &&
          value.duration > 0 &&
          value.duration <= maxSeconds &&
          typeof value.version === 'string'
        )
          describe(value)
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(timeout))
    return () => {
      window.clearTimeout(timeout)
      ctrl.abort()
    }
  }, [ready, endpoint, info])
  function stop() {
    window.clearTimeout(hold.current)
    window.clearTimeout(timer.current)
    active.current = false
    held.current = false
    loading.current?.abort()
    loading.current = null
    video.current?.pause()
    setMode('still')
  }
  useEffect(() => {
    if (!available) return
    const leave = () => {
      if (document.hidden) stop()
    }
    document.addEventListener('visibilitychange', leave)
    window.addEventListener('blur', stop)
    return () => {
      document.removeEventListener('visibilitychange', leave)
      window.removeEventListener('blur', stop)
      window.clearTimeout(hold.current)
      window.clearTimeout(timer.current)
      active.current = false
      loading.current?.abort()
      frames.current.forEach((v) => URL.revokeObjectURL(v))
      frames.current = []
    }
  }, [available])
  useEffect(() => {
    if (!ready || hidden) stop()
  }, [ready, hidden])
  function fail() {
    stop()
    setMode('failed')
    timer.current = window.setTimeout(() => setMode('still'), 2500)
  }
  async function alternate() {
    if (!active.current || loading.current) return
    if (!info || !source) {
      fail()
      return
    }
    fallback.current = true
    window.clearTimeout(timer.current)
    // The server may spend up to 16 seconds decoding a silent preview.
    setMode('sampling')
    timer.current = window.setTimeout(fail, 20000)
    video.current?.pause()
    const ctrl = (loading.current = new AbortController())
    try {
      if (!frames.current.length) {
        const list = await readFrames(await motionRequest(source + '&mode=frames', ctrl.signal))
        if (ctrl.signal.aborted || !active.current) return
        frames.current = list.map((v) => URL.createObjectURL(v))
      }
      window.clearTimeout(timer.current)
      const list = frames.current
      const delay = Math.max(32, (1000 * info.duration) / list.length)
      let i = 0
      const tick = () => {
        if (!active.current || ctrl.signal.aborted) return
        if (i >= list.length) {
          stop()
          return
        }
        present(list[i++])
        setMode('frames')
        timer.current = window.setTimeout(tick, delay)
      }
      tick()
    } catch {
      if (!ctrl.signal.aborted) fail()
    }
  }
  function play() {
    const v = video.current
    if (!v || !url || active.current) return
    window.clearTimeout(timer.current)
    if (!source && v.readyState > 0 && !(v.duration > 0 && v.duration <= maxSeconds)) {
      fail()
      return
    }
    active.current = true
    setMode('waiting')
    if (
      fallback.current ||
      (info && /^(?:hvc1|hev1)$/.test(info.codec) && !v.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"'))
    ) {
      void alternate()
      return
    }
    // A suspended or broken media request must not leave the spinner running.
    timer.current = window.setTimeout(() => void alternate(), 10000)
    if (v.getAttribute('src') !== url) v.src = url
    v.muted = muted
    if (v.readyState > 0) v.currentTime = 0
    void v.play().catch((e) => {
      if (e.name !== 'AbortError' && active.current) void alternate()
    })
  }
  function endHold() {
    window.clearTimeout(hold.current)
    const wasHeld = held.current
    if (wasHeld) stop()
    return wasHeld
  }
  function beginHold() {
    window.clearTimeout(hold.current)
    if (!url || active.current) return
    hold.current = window.setTimeout(() => {
      held.current = true
      play()
    }, 340)
  }
  const layers = available && (
    <>
      <video
        className={'live-layer picture-full' + (mode === 'video' ? ' ready' : '')}
        aria-hidden
        playsInline
        preload="none"
        muted={muted}
        ref={video}
        disablePictureInPicture
        disableRemotePlayback
        onLoadedMetadata={({ currentTarget: v }) => {
          if (!source && !(v.duration > 0 && v.duration <= maxSeconds)) fail()
        }}
        onPlaying={({ currentTarget: v }) => {
          if (!active.current || fallback.current) {
            v.pause()
            return
          }
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(stop, 12000)
          setMode('video')
        }}
        onEnded={() => {
          if (!fallback.current) stop()
        }}
        onError={() => void alternate()}
      />
      {mode === 'frames' && frame && (
        <img className="live-layer picture-full ready" src={frame} alt="" draggable={false} />
      )}
    </>
  )
  // This group belongs to the fixed toolbar, outside the zoomed and swiped track.
  const sound = mode === 'waiting' || mode === 'video'
  const controls = available && (
    <GlassTools
      label={t('实况照片', 'Live Photo')}
      className={'live-controls' + (playing ? ' live-active bg-[#ffd552] text-neutral-900' : '')}
    >
      <GlassButtonGroupItem
        className="live-toggle"
        aria-label={playing ? t('停止实况', 'Stop Live Photo') : t('播放实况', 'Play Live Photo')}
        aria-pressed={playing}
        onClick={() => (playing ? stop() : play())}
      >
        {mode === 'failed' ? (
          t('无法播放', 'Unavailable')
        ) : (
          <>
            {waiting ? (
              <LoaderCircle size={16} className="spin" />
            ) : playing ? (
              <Pause size={15} fill="currentColor" />
            ) : (
              <i className="live-mark" />
            )}
            {!sound && 'LIVE'}
          </>
        )}
      </GlassButtonGroupItem>
      {sound && (
        <GlassButtonGroupItem
          aria-label={muted ? t('开启声音', 'Unmute') : t('静音', 'Mute')}
          className="live-sound"
          onClick={() => {
            if (video.current) video.current.muted = !muted
            mute(!muted)
          }}
        >
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </GlassButtonGroupItem>
      )}
    </GlassTools>
  )
  return { layers, controls, beginHold, endHold, available }
}
