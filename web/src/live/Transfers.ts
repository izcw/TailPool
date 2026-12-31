import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from './api'

export type Transfer = {
  name: string
  at: number
  upload: boolean
  sent?: { via: string; receiver: string; root: string; parts: string[]; changed: number }
  folder?: boolean
  token?: string
  subfolder?: string
  size?: number
  changed?: number
  identity?: string
  server: string
  target: string
  root: string
  rootName: string
  parts: string[]
}
export type TransferState =
  'present' | 'deleted' | 'moved' | 'replaced' | 'changed' | 'unavailable' | 'checking'
export const logKey = 'pf.transfers.v2'
export function storedTransfers(): Transfer[] {
  try {
    const data = JSON.parse(sessionStorage.getItem(logKey) || '[]')
    return Array.isArray(data)
      ? data
          .filter(
            (x) =>
              x &&
              typeof x.root === 'string' &&
              typeof x.name === 'string' &&
              typeof x.target === 'string' &&
              (x.subfolder === undefined || typeof x.subfolder === 'string') &&
              /^[a-zA-Z0-9_-]{1,128}$/.test(x.target) &&
              (x.sent === undefined ||
                (x.sent &&
                  /^[a-zA-Z0-9_-]{1,128}$/.test(x.sent.via) &&
                  /^[a-zA-Z0-9_-]{1,128}$/.test(x.sent.receiver) &&
                  typeof x.sent.root === 'string' &&
                  Array.isArray(x.sent.parts) &&
                  x.sent.parts.every((p: unknown) => typeof p === 'string') &&
                  typeof x.sent.changed === 'number')) &&
              Array.isArray(x.parts) &&
              x.parts.every((p: unknown) => typeof p === 'string'),
          )
          .slice(0, 100)
      : []
  } catch {
    return []
  }
}

// Saved downloads remain local even when the source was another computer.
// Browser downloads track their source since the OS owns the destination.
export function transferBase(source: string, desktop: boolean) {
  return desktop ? '/api/library/' + encodeURIComponent(source === 'host' ? 'local' : source) + '/' : '/api/'
}
function endpoint(entry: Transfer, desktop: boolean) {
  if (entry.sent)
    return (
      transferBase(entry.sent.via, desktop) + 'sent-states?target=' + encodeURIComponent(entry.sent.receiver)
    )
  return transferBase(entry.token ? 'host' : entry.target, desktop) + 'transfer-states'
}
function probe(entry: Transfer) {
  return entry.token
    ? { token: entry.token }
    : {
        share: entry.root,
        path: entry.parts.join('/'),
        folder: entry.folder,
        changed: entry.changed,
        size: entry.size,
        identity: entry.identity,
      }
}
const outcomes = new Set(['present', 'deleted', 'moved', 'replaced', 'changed', 'unavailable'])
async function check(url: string, items: Transfer[], signal: AbortSignal) {
  try {
    const states = await request<TransferState[]>(url, { items: items.map(probe) }, signal)
    if (Array.isArray(states) && states.length === items.length && states.every((s) => outcomes.has(s)))
      return states
  } catch {
    /* A network problem never establishes deletion. */
  }
  return items.map(() => 'unavailable' as const)
}
export function useTransferChecks(items: Transfer[], active: boolean, desktop: boolean, revision: number) {
  const [states, set] = useState(new Map<Transfer, TransferState>())
  const manual = useRef<(() => Promise<unknown>) | undefined>(undefined)
  const refresh = useCallback(() => manual.current?.(), [])
  useEffect(() => {
    if (!active || !items.length) {
      set(new Map())
      return
    }
    const groups = new Map<string, Transfer[]>()
    for (const entry of items) {
      const key = endpoint(entry, desktop)
      const group = groups.get(key) || []
      groups.set(key, group)
      group.push(entry)
    }
    const pending = new Map<string, AbortController>()
    function run() {
      if (document.hidden) return Promise.resolve()
      const tasks: Promise<void>[] = []
      for (const [url, group] of groups) {
        if (pending.has(url)) continue
        const ctrl = new AbortController()
        pending.set(url, ctrl)
        const timeout = window.setTimeout(() => ctrl.abort(), 14000)
        tasks.push(
          check(url, group, ctrl.signal)
            .then((response) => {
              if (pending.get(url) !== ctrl) return
              pending.delete(url)
              set((previous) => {
                const next = new Map(previous)
                group.forEach((item, i) => next.set(item, response[i]))
                return next
              })
            })
            .finally(() => clearTimeout(timeout)),
        )
      }
      return Promise.all(tasks)
    }
    manual.current = () => {
      pending.forEach((ctrl) => ctrl.abort())
      pending.clear()
      return run()
    }
    void run()
    const timer = window.setInterval(run, 6500)
    document.addEventListener('visibilitychange', run)
    window.addEventListener('focus', run)
    window.addEventListener('online', run)
    return () => {
      manual.current = undefined
      clearInterval(timer)
      document.removeEventListener('visibilitychange', run)
      window.removeEventListener('focus', run)
      window.removeEventListener('online', run)
      pending.forEach((c) => c.abort())
      pending.clear()
    }
  }, [active, desktop, items, revision])
  const status = (entry: Transfer): TransferState => (active ? states.get(entry) || 'checking' : 'present')
  return { status, refresh }
}
