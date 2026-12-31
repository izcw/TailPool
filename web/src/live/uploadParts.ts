import { ApiError, apiHeaders, params } from './api'

export const partBytes = 8 * 1024 * 1024
const encoder = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
async function digest(data: Uint8Array<ArrayBuffer>) {
  // Tailscale HTTP sites on iPhone may not be secure browser contexts.
  if (globalThis.crypto?.subtle) return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
  const { sha256 } = await import('@noble/hashes/sha2.js')
  return hex(sha256(data))
}

type Reply = {
  offset?: number
  hashes?: string[] | null
  digest?: string
  ok?: boolean
  name?: string
  size?: number
  changed?: number
  identity?: string
}

// Use the existing authorization and upload progress path for each bounded
// piece. Always settle on timeout or abort, including while backing off.
function post(url: string, body: Blob | undefined, signal: AbortSignal, progress?: (n: number) => void) {
  return new Promise<Reply>((resolve, reject) => {
    signal.throwIfAborted()
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    apiHeaders(url).forEach((value, key) => xhr.setRequestHeader(key, value))
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.responseType = 'json'
    xhr.timeout = 180000
    const cancel = () => xhr.abort()
    signal.addEventListener('abort', cancel, { once: true })
    xhr.onloadend = () => signal.removeEventListener('abort', cancel)
    xhr.onabort = () => reject(new Error('cancelled'))
    xhr.onerror = xhr.ontimeout = () => reject(new ApiError(503, '上传连接中断。'))
    if (progress) xhr.upload.onprogress = (e) => progress(e.loaded)
    xhr.onload = () => {
      const data = xhr.response
      if (xhr.status < 200 || xhr.status >= 300)
        return reject(new ApiError(xhr.status, data?.error || '上传未完成。', data?.code))
      if (!data || typeof data !== 'object') return reject(new ApiError(502, '没有收到有效的分段确认。'))
      resolve(data)
    }
    xhr.send(body)
  })
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(new Error('cancelled'))
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export async function sendParts(
  base: string,
  share: string,
  path: string,
  file: File,
  signal: AbortSignal,
  progress: (n: number, retrying?: boolean) => void,
  wait?: () => Promise<void>,
) {
  if (file.size > 16 * 1024 ** 3) throw new ApiError(413, '单个文件上限为 16 GiB。')
  const key =
    'tailpool.part.' +
    (await digest(
      encoder.encode(JSON.stringify([base, share, path, file.name, file.size, file.lastModified])),
    ))
  let id = hex(crypto.getRandomValues(new Uint8Array(16)))
  try {
    const saved = localStorage.getItem(key)
    if (saved && /^[a-f0-9]{32}$/.test(saved)) id = saved
    else localStorage.setItem(key, id)
  } catch {
    /* A private tab can still retry within this selection. */
  }
  const forget = () => {
    try {
      localStorage.removeItem(key)
    } catch {
      /* Storage unavailable. */
    }
  }
  const url = base + 'upload-part?' + params(share, path, { id, name: file.name, total: String(file.size) })
  let confirmed = 0
  async function retry(step: string, body?: Blob) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await post(
          url + '&step=' + step,
          body,
          signal,
          body ? (loaded) => progress(Math.min(0.99, (confirmed + loaded) / file.size)) : undefined,
        )
      } catch (error) {
        if (
          signal.aborted ||
          !(error instanceof ApiError) ||
          (![408, 429, 502, 503, 504].includes(error.status) && error.code !== 'busy')
        )
          throw error
        if (attempt === 5)
          throw new ApiError(503, '连接中断，请检查目标目录。24 小时内在原目录重新选择相同文件可继续上传。')
        progress(confirmed / file.size, true)
        await pause(500 * 2 ** attempt, signal)
      }
    }
  }
  try {
    const state = await retry('check')
    const previous = state.hashes ?? []
    if (
      !Array.isArray(previous) ||
      previous.length > Math.ceil(file.size / partBytes) ||
      state.offset !== Math.min(file.size, previous.length * partBytes)
    )
      throw new ApiError(502, '无法确认续传位置。')
    const hashes: string[] = []
    for (let offset = 0; offset < file.size; offset += partBytes) {
      await wait?.()
      signal.throwIfAborted()
      const piece = file.slice(offset, offset + partBytes)
      const hash = await digest(new Uint8Array(await piece.arrayBuffer()))
      if (hashes.length < previous.length) {
        if (previous[hashes.length] !== hash)
          throw new ApiError(409, '所选文件内容已变化，未拼接旧文件。请重新选择。')
      } else {
        const result = await retry('part&offset=' + offset + '&digest=' + hash, piece)
        if (result.offset !== offset + piece.size || result.digest !== hash)
          throw new ApiError(502, '分段校验失败，未确认上传。')
      }
      hashes.push(hash)
      confirmed += piece.size
      progress(Math.min(0.99, confirmed / file.size))
    }
    await wait?.()
    const result = await retry('commit&digest=' + (await digest(encoder.encode(hashes.join('')))))
    if (
      result.ok !== true ||
      result.name !== file.name ||
      result.size !== file.size ||
      typeof result.changed !== 'number' ||
      !Number.isFinite(result.changed)
    )
      throw new ApiError(502, '未收到完整的上传确认，请检查目标文件夹。')
    forget()
    progress(1)
    return { changed: result.changed, identity: result.identity, size: result.size }
  } catch (error) {
    if (signal.aborted || (error instanceof ApiError && [400, 403, 404, 409, 413].includes(error.status))) {
      forget()
      // A cancel never requests publication. Offline sessions also expire on the server.
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 4000)
      void post(url + '&step=abort', undefined, controller.signal)
        .catch(() => {})
        .finally(() => clearTimeout(timer))
    }
    throw error
  }
}
