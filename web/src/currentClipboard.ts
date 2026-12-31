import { useCallback, useEffect, useRef, useState } from 'react'

export type Draft = { text: string; files: File[] }
export const blank: Draft = { text: '', files: [] }
export const maxClipFile = 64 * 1024 * 1024
export function imageName(mime: string) {
  const ext: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/heic': 'heic',
  }
  const date = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')
  return 'Clipboard-' + date + '.' + (ext[mime] || 'bin')
}

async function readSystem(): Promise<Draft> {
  const clipboard = navigator.clipboard
  if (!clipboard?.read) return { text: await clipboard.readText(), files: [] }
  const items = await clipboard.read()
  const files: File[] = []
  const lines: string[] = []
  for (const item of items) {
    const media = item.types.find((type) => /^image\/(png|jpeg|webp|gif|avif|heic)$/i.test(type))
    if (media) {
      const blob = await item.getType(media)
      files.push(new File([blob], imageName(media), { type: media }))
      continue
    }
    const type = item.types.find((t) => t === 'text/plain') || item.types.find((t) => t === 'text/uri-list')
    if (type) lines.push(await (await item.getType(type)).text())
    else if (item.types.includes('text/html')) {
      // Template contents stay inert. Never inject clipboard HTML or load
      // external images, links, scripts or tracking data for a preview.
      const template = document.createElement('template')
      template.innerHTML = await (await item.getType('text/html')).text()
      lines.push(template.content.textContent || '')
    }
  }
  return { text: lines.join('\n'), files }
}
export function pasted(data: DataTransfer): Draft {
  const files = Array.from(data.files)
  if (!files.length)
    for (const item of Array.from(data.items)) {
      if (item.kind === 'file') {
        const file = item.getAsFile()
        if (file) files.push(file)
      }
    }
  return { files, text: files.length ? '' : data.getData('text/plain') || data.getData('text/uri-list') }
}

// Keep only a content fingerprint in memory for this tab. Browser reads
// invent a new image filename every time, so names are not an identity.
// Nothing is written to localStorage and the OS clipboard isn't modified.
const added = new Map<string, Promise<string>>()
async function fingerprint(value: Draft) {
  if (!globalThis.crypto?.subtle || value.files.some((f) => f.size > maxClipFile)) return ''
  try {
    async function digest(data: ArrayBuffer) {
      const bytes = await crypto.subtle.digest('SHA-256', data)
      return Array.from(new Uint8Array(bytes)).join('.')
    }
    const parts = [await digest(new TextEncoder().encode(value.text).buffer)]
    for (const f of value.files) parts.push(f.type + '/' + (await digest(await f.arrayBuffer())))
    return parts.join('|')
  } catch {
    return ''
  }
}

// Only inspect the local clipboard while this screen is visible and focused.
// Never send or persist the result here. Sending is a separate explicit action.
export function useCurrentClipboard(enabled: boolean, server: string) {
  const [draft, set] = useState<Draft>(blank)
  const [access, permission] = useState<'manual' | 'empty' | 'ready' | 'reading'>('empty')
  const [blocked, block] = useState(false)
  const attempt = useRef(0)
  const localDraft = useRef<Draft>(blank)
  const pending = useRef(false)
  const denied = useRef(false)
  // Refresh can fail on HTTP or when permission is denied. Keep an explicit
  // paste in that case, but discard stale previews read from the system.
  const manual = useRef(false)
  const stage = useCallback((next: Draft, pastedByUser = true) => {
    manual.current = pastedByUser && next !== blank
    attempt.current++
    localDraft.current = next
    set(next)
    permission(next.text || next.files.length ? 'ready' : 'empty')
  }, [])
  const consumed = useCallback(
    (sent: Draft) => {
      const identity = fingerprint(sent)
      added.set(server, identity)
      if (localDraft.current === sent) stage(blank)
      else {
        const other = localDraft.current
        void Promise.all([identity, fingerprint(other)]).then(([a, b]) => {
          if (a && a === b && localDraft.current === other) stage(blank)
        })
      }
    },
    [stage, server],
  )
  const read = useCallback(
    async (explicit = false) => {
      if (
        !enabled ||
        pending.current ||
        document.hidden ||
        (!explicit && (!document.hasFocus() || denied.current || document.querySelector('dialog[open]')))
      )
        return
      if (!navigator.clipboard?.read && !navigator.clipboard?.readText) {
        if (!manual.current) stage(blank)
        permission('manual')
        return
      }
      const id = ++attempt.current
      pending.current = true
      try {
        // Safari requires a user gesture. Chromium also supports a per-site
        // read permission. Avoid repeat prompts on focus or visibility changes.
        if (!explicit) {
          try {
            const p = await navigator.permissions.query({ name: 'clipboard-read' as PermissionName })
            if (p.state === 'denied') {
              if (id === attempt.current) {
                denied.current = true
                if (!manual.current) stage(blank)
                block(true)
                permission('manual')
              }
              return
            }
          } catch {
            if (id === attempt.current) permission('manual')
            return
          }
        }
        if (id !== attempt.current || document.hidden) return
        permission('reading')
        const next = await readSystem()
        if (id !== attempt.current || document.hidden) return
        const previous = added.get(server)
        const signature = previous && (await fingerprint(next))
        const same = signature && signature === (await previous)
        if (id !== attempt.current || document.hidden) return
        denied.current = false
        block(false)
        if (!same && previous === added.get(server)) added.delete(server)
        stage(same ? blank : next, false)
      } catch {
        if (id !== attempt.current) return
        denied.current = true
        block(true)
        if (!manual.current) stage(blank)
        permission('manual')
      } finally {
        pending.current = false
      }
    },
    [enabled, stage, server],
  )
  useEffect(() => {
    if (!enabled) {
      stage(blank)
      return
    }
    const sync = () => {
      void read()
    }
    const front = () => {
      if (document.hidden) {
        attempt.current++
        stage(blank)
      } else sync()
    }
    const paste = (e: ClipboardEvent) => {
      if (
        !e.clipboardData ||
        document.querySelector('dialog[open]') ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLInputElement
      )
        return
      const next = pasted(e.clipboardData)
      if (!next.files.length && !next.text) return
      e.preventDefault()
      stage(next)
    }
    let timer = 0
    const changed = () => {
      clearTimeout(timer)
      timer = window.setTimeout(sync, 80)
    }
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', front)
    document.addEventListener('paste', paste)
    document.addEventListener('copy', changed)
    document.addEventListener('cut', changed)
    navigator.clipboard?.addEventListener?.('clipboardchange', changed)
    sync()
    return () => {
      attempt.current++
      clearTimeout(timer)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', front)
      document.removeEventListener('paste', paste)
      document.removeEventListener('copy', changed)
      document.removeEventListener('cut', changed)
      navigator.clipboard?.removeEventListener?.('clipboardchange', changed)
    }
  }, [enabled, read, stage])
  return {
    draft,
    consumed,
    stage,
    access,
    read,
    manualPaste:
      access === 'manual' || blocked || (!navigator.clipboard?.read && !navigator.clipboard?.readText),
  }
}

export async function asPng(source: Blob): Promise<Blob> {
  if (source.type === 'image/png') return source
  const url = URL.createObjectURL(source)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    if (img.naturalWidth * img.naturalHeight > 32_000_000) throw Error('Large file')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error()
    ctx.drawImage(img, 0, 0)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject()), 'image/png'),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}
