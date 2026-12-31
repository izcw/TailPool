import type { Machine as OS, Device } from '../model'
export type Machine = { alias?: string; name: string; ip: string; machine: OS }
export type DriveShare = {
  id: string
  name: string
  upload: boolean
  edit: boolean
  changed: number
  available?: boolean
}
export type Status = {
  recovery?: boolean
  restricted?: boolean
  editShare?: boolean
  device: Machine
  shares: DriveShare[]
  liveUpload?: boolean
  partUpload?: boolean
  firstShareReady?: boolean
}
export type FolderChoice = DriveShare & { path: string; shared: boolean }
export type WallpaperMode = '' | 'local' | 'off'
export type State = {
  probing?: boolean
  firstShareReady?: boolean
  wallpaper?: WallpaperMode
  alias?: string
  appearance?: { theme?: 'auto' | 'light' | 'dark'; language?: 'auto' | 'zh' | 'en' }
  downloadPath?: string
  defaultDownloadPath?: string
  byServer?: boolean
  active: boolean
  pending: boolean
  autostart: boolean
  loginError?: string
  identityChanged?: boolean
  platform: OS
  hostname: string
  device?: Machine
  shares: FolderChoice[]
  offline?: string
  tailscaleIssue?: 'missing' | 'login' | 'stopped' | 'approval' | 'starting' | 'offline'
  notice?: string
  url?: string
  qr?: string
  port: number
}
export type Peer = Device & { skipWallpaper?: boolean; port: number; alias?: string; original?: string }
export type Roster = { order?: string[]; saved: Peer[]; found: Peer[]; offline: boolean }
export type RecentPage = { items: (RemoteEntry & { share: string; parent: string })[]; limited: boolean }
let control = ''
export function configureLocal(key: string) {
  control = key
}
function localSecret(url: string) {
  return /^\/api\/(?:library|manage)\//.test(url) ? control : ''
}
export function apiHeaders(url: string) {
  const h = new Headers({ 'X-PrivateFiles': '1' })
  const nonce = localSecret(url)
  if (nonce) h.set('X-PrivateFiles-Control', nonce)
  return h
}
export function motionRequest(url: string, signal: AbortSignal) {
  return fetch(url, {
    headers: apiHeaders(url),
    signal,
    cache: 'no-store',
    redirect: 'error',
    priority: 'low',
  })
}

export async function fetchWallpaper(id: string, tag: string, signal: AbortSignal) {
  const base = location.pathname === '/manage' ? '/api/manage/' : '/api/'
  const url = base + 'wallpaper' + (id === 'host' ? '' : '?peer=' + encodeURIComponent(id))
  const headers = apiHeaders(url)
  if (tag) headers.set('If-None-Match', tag)
  const res = await fetch(url, { headers, signal, cache: 'no-store', redirect: 'error', priority: 'low' })
  if (res.status === 304 && tag && res.headers.get('ETag') === tag) return
  if (res.status !== 200 || res.headers.get('Content-Type') !== 'image/jpeg') return null
  const blob = await res.blob()
  if (!blob.size || blob.size > 65536) return null
  return { blob, tag: res.headers.get('ETag') || '' }
}

export type RemoteEntry = {
  revision?: string
  live?: boolean
  name: string
  folder: boolean
  changed: number
  size: number
}
export type Page = {
  watch?: string
  snapshot?: string
  stamp?: string
  start: number
  items: RemoteEntry[]
  offset: number
  total: number
}
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    msg: string,
    public readonly code?: string,
  ) {
    super(msg)
  }
}
export async function request<T>(
  url: string,
  body?: unknown,
  signal?: AbortSignal,
  tag?: string,
): Promise<T> {
  const headers = apiHeaders(url)
  if (tag) headers.set('If-Match', tag)
  if (body !== undefined)
    headers.set('Content-Type', body instanceof Blob ? 'application/octet-stream' : 'application/json')
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    cache: 'no-store',
    redirect: 'error',
    signal,
    body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw new ApiError(response.status, data.error || '操作失败')
  return data as T
}
export const message = (err: unknown) =>
  err instanceof ApiError ? err.message : '连接已中断，请检查 Tailscale 和电脑上的共享状态。'
export function params(share: string, path: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({ share, path, ...extra }).toString()
}
export function sendFile(
  base: string,
  share: string,
  path: string,
  file: File,
  signal: AbortSignal,
  progress: (n: number) => void,
  pair?: { name: string; movie: File },
) {
  return new Promise<{ changed: number; identity?: string; size?: number }>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const cancel = () => xhr.abort()
    if (signal.aborted) {
      reject(new Error('cancelled'))
      return
    }
    signal.addEventListener('abort', cancel, { once: true })
    // Keep the original File objects as Blob parts. The receiving computer
    // checks both streams and writes the archive without a client-side ZIP.
    const url = pair
      ? base +
        'upload-live?' +
        params(share, path, {
          name: pair.name,
          photoBytes: String(file.size),
          clip: pair.movie.name.split('.').pop()!.toLowerCase(),
        })
      : base + 'upload?' + params(share, path, { name: file.name })
    xhr.open('POST', url)
    apiHeaders(url).forEach((value, key) => xhr.setRequestHeader(key, value))
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.responseType = 'json'
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) progress(e.loaded / e.total)
    }
    xhr.onloadend = () => signal.removeEventListener('abort', cancel)
    xhr.onerror = () => reject(new Error('offline'))
    xhr.onabort = () => reject(new Error('cancelled'))
    xhr.onload = () => {
      const result = xhr.response
      if (xhr.status !== 201)
        return reject(new ApiError(xhr.status, result?.error || '上传失败', result?.code))
      if (
        result?.ok !== true ||
        result.name !== (pair?.name ?? file.name) ||
        !Number.isFinite(result.changed) ||
        (!pair && result.size !== undefined && result.size !== file.size)
      )
        return reject(new ApiError(502, '未收到完整的上传确认，请检查目标文件夹。'))
      resolve({ changed: result.changed, identity: result.identity, size: result.size })
    }
    xhr.send(pair ? new Blob([file, pair.movie]) : file)
  })
}

export async function saveText(url: string, etag: string, body: string) {
  const headers = apiHeaders(url)
  headers.set('Content-Type', 'text/plain; charset=utf-8')
  headers.set('If-Match', etag)
  const res = await fetch(url, { method: 'POST', headers, body, redirect: 'error' })
  if (!res.ok) throw new ApiError(res.status, (await res.json()).error)
  const result = (await res.json()) as { ok?: boolean; size?: number; changed?: number; revision?: string }
  if (result?.ok !== true || (result.size !== undefined && result.size !== new Blob([body]).size))
    throw new ApiError(502, '未收到完整的保存确认，请检查文件。')
  return {
    revision: result.revision,
    size: result.size ?? new Blob([body]).size,
    changed: result.changed ?? Date.now(),
  }
}
export function address(peer: Peer) {
  const octets = peer.address.split('.')
  if (
    octets.length !== 4 ||
    octets.some((n) => !/^(0|[1-9][0-9]{0,2})$/.test(n) || Number(n) > 255) ||
    octets[0] !== '100' ||
    Number(octets[1]) < 64 ||
    Number(octets[1]) > 127 ||
    !Number.isInteger(peer.port) ||
    peer.port < 1024 ||
    peer.port > 65535
  )
    return ''
  return 'http://' + peer.address + ':' + peer.port + '/'
}

type TransferPayload = {
  path: string
  changed: number
  size: number
  target: string
  destShare: string
  destPath: string
}
export type Receipt = { ok: true; name: string; changed: number; identity?: string }
type TransferEvent = Partial<Receipt> & { sent?: number; status?: number; error?: string }

// The browser only receives progress/receipts. The file goes directly from
// the source TailPool service to the receiving service on Tailscale.
export async function sendTransfer(
  url: string,
  payload: TransferPayload,
  signal: AbortSignal,
  progress: (sent: number) => void,
): Promise<Receipt> {
  const headers = apiHeaders(url)
  headers.set('Content-Type', 'application/json')
  headers.set('Accept', 'application/x-ndjson')
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
    cache: 'no-store',
    redirect: 'error',
  })
  const error = () => new ApiError(502, '未收到传输确认，请检查目标文件夹。')
  function result(event: TransferEvent): Receipt | undefined {
    if (event.error) throw new ApiError(event.status || response.status, event.error)
    if (event.ok && event.name === payload.path.split('/').at(-1) && typeof event.changed === 'number')
      return event as Receipt
    if (typeof event.sent !== 'number' || !Number.isFinite(event.sent)) throw error()
    progress(Math.max(0, Math.min(payload.size, event.sent)))
  }
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/x-ndjson')) {
    const data = await response.json()
    if (!response.ok) throw new ApiError(response.status, data.error || '传输失败')
    const receipt = result(data)
    if (!receipt) throw error()
    return receipt
  }
  if (!response.body) throw error()
  const stream = response.body.getReader(),
    decoder = new TextDecoder()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await stream.read()
      pending += decoder.decode(value, { stream: !done })
      const lines = pending.split('\n')
      pending = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        const event = result(JSON.parse(line))
        if (event) return event
      }
      if (done || pending.length > 65536) throw error()
    }
  } finally {
    await stream.cancel().catch(() => {})
  }
}
