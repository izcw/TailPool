import { useEffect, useEffectEvent, useState } from 'react'
import { DeviceNotice, type DeviceIssue } from '../Views'
import { request, ApiError, type Peer, type Status } from './api'

export function isStatus(value: Status) {
  return (
    !!value?.device &&
    typeof value.device.name === 'string' &&
    Array.isArray(value.shares) &&
    value.shares.every((s) => s && typeof s.id === 'string' && typeof s.name === 'string')
  )
}
export function connectionIssue(e: unknown): DeviceIssue {
  if (e instanceof ApiError) {
    if (e.status === 401 || e.status === 403) return 'denied'
    if (e.code === 'offline' || /离线|Tailscale 尚未连接/.test(e.message)) return 'offline'
  }
  return 'unavailable'
}

// Leave the browser and the local library mounted until the destination
// answers. A late reply must never change devices after the user navigates.
export function DeviceVisit({
  peer,
  desktop,
  ready,
  checking,
  reload,
  open,
  attempt,
}: {
  peer?: Peer
  desktop: boolean
  ready: boolean
  checking: boolean
  reload: (force: boolean) => Promise<void>
  open: (peer: Peer, status?: Status) => void
  attempt: number
}) {
  const [issue, show] = useState<DeviceIssue>('checking')
  const [again, retry] = useState(0)
  const id = peer?.id,
    online = peer?.online,
    port = peer?.port,
    ip = peer?.address
  const enter = useEffectEvent((status?: Status) => {
    if (peer?.online && location.hash.split('?')[0] === '#/device/' + encodeURIComponent(peer.id))
      open(peer, status)
  })
  useEffect(() => {
    if (!id || !online) return
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || id === 'host' || id === 'local') {
      show('removed')
      return
    }
    const ctrl = new AbortController()
    let left = false
    show('checking')
    const timer = setTimeout(() => {
      ctrl.abort()
      if (!left) show('unavailable')
    }, 6000)
    async function check() {
      const signal = ctrl.signal
      if (desktop) {
        const status = await request<Status>('/api/library/' + id + '/device', undefined, signal)
        if (!isStatus(status)) throw Error('Invalid device')
        if (signal.aborted) return
        if (!status.shares.length && !status.firstShareReady) show('empty')
        else enter(status)
        return
      }
      // Browsers cannot read another origin directly. Ask this server about
      // its own authorised peer. It never dials a browser-supplied port.
      const result = await request<{ state: string; port?: number; ip?: string }>(
        '/api/availability?target=' + id,
        undefined,
        signal,
      )
      if (signal.aborted) return
      if (result.ip && result.ip !== ip) {
        show('unavailable')
        return
      }
      if (result.state === 'offline') show('offline')
      else if (result.port && result.port !== port) enter()
      else if (result.state === 'empty') show('empty')
      else if (result.state === 'available') enter()
      else show('unavailable')
    }
    void check()
      .catch((e) => {
        if (left || ctrl.signal.aborted) return
        // Servers older than 0.5.4 only support direct device navigation.
        if (!desktop && e instanceof ApiError && e.status === 404) enter()
        else show(connectionIssue(e))
      })
      .finally(() => clearTimeout(timer))
    return () => {
      left = true
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [id, online, ip, port, desktop, again, attempt])

  const current = !peer ? (ready ? 'removed' : 'checking') : online ? issue : 'offline'
  return (
    <DeviceNotice
      device={peer}
      issue={current}
      busy={current === 'offline' && checking}
      retry={
        current === 'removed'
          ? undefined
          : () => {
              if (current === 'offline') void reload(true)
              retry((n) => n + 1)
            }
      }
    />
  )
}
