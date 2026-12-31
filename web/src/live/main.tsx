import { createRoot } from 'react-dom/client'
import { useCallback, useState, useEffect, useRef } from 'react'
import { ChevronLeft } from 'lucide-react'
import { DeviceNotice, type DeviceIssue } from '../Views'
import { isStatus, connectionIssue } from './DeviceVisit'
import { configureLocal, request, ApiError, message } from './api'
import type { Status, Peer } from './api'
import { useHost } from './Panel'
import { Drive } from './Drive'
import { Language, useT } from '../controls'
import type { Translate } from '../controls'
import { readPreferences } from '../storage'
import '../style.css'
import './live.css'
import './sharing.css'

// Only the loopback launcher uses a secret. Remove it from the address bar
// before rendering. The network app needs no browser credential or PIN.
const local = location.pathname === '/manage'
if (local) {
  const key = new URLSearchParams(location.hash.slice(1)).get('control')
  if (key) history.replaceState(null, '', location.pathname)
  try {
    if (key) sessionStorage.setItem('pf.controller', key)
    configureLocal(key || sessionStorage.getItem('pf.controller') || '')
  } catch {
    configureLocal(key || '')
  }
} else if (location.hash.startsWith('#pair=')) {
  history.replaceState(null, '', location.pathname)
}

function Application() {
  const t = useT()
  const { desk, panel, error: localError, ended, reload } = useHost(local)
  const [peer, setPeer] = useState<Peer>()
  // Keep each device's last successful folder in this tab only. It must
  // survive switching libraries, which remounts Drive with a different key.
  const [folders] = useState(() => new Map<string, string>())
  const [remote, setRemote] = useState<Status>()
  const [error, fail] = useState('')
  const [busy, work] = useState(false)
  const [issue, setIssue] = useState<DeviceIssue>('unavailable')
  const base = local ? '/api/library/' + (peer?.id || 'local') + '/' : '/api/'
  const network = !local || !!peer
  const active = network ? remote : desk?.status
  const current = useRef<AbortController | null>(null)
  // DeviceVisit just validated this peer. Consume its response once instead
  // of competing with the first folder requests for the same connection.
  const verifiedPeer = useRef<string | undefined>(undefined)
  const connect = useCallback(async () => {
    if (!network) {
      void reload()
      return
    }
    if (current.current) return
    const ctrl = new AbortController()
    current.current = ctrl
    work(true)
    const timer = setTimeout(() => ctrl.abort(), 6000)
    try {
      const status = await request<Status>(base + 'device', undefined, ctrl.signal)
      if (!isStatus(status)) throw Error('Invalid device')
      if (ctrl === current.current) {
        setRemote((prev) => (JSON.stringify(prev) === JSON.stringify(status) ? prev : status))
        fail('')
      }
    } catch (e) {
      if (ctrl === current.current) {
        // A transient network failure must not erase an unsaved text draft.
        // A rejected identity or a stopped share invalidates the view.
        setIssue(connectionIssue(e))
        if (e instanceof ApiError) setRemote(undefined)
        fail(
          e instanceof ApiError && e.status === 401
            ? t('请更新对方电脑的 TailPool。', 'Please update TailPool on the remote computer.')
            : message(e),
        )
      }
    } finally {
      clearTimeout(timer)
      if (ctrl === current.current) {
        work(false)
        current.current = null
      }
    }
  }, [base, network, reload, t])
  useEffect(() => {
    if (!network) return
    if (!verifiedPeer.current || verifiedPeer.current !== peer?.id) void connect()
    verifiedPeer.current = undefined
    const poll = () => {
      if (!document.hidden) void connect()
    }
    const timer = setInterval(poll, 10000)
    window.addEventListener('online', poll)
    document.addEventListener('visibilitychange', poll)
    return () => {
      current.current?.abort()
      current.current = null
      window.removeEventListener('online', poll)
      document.removeEventListener('visibilitychange', poll)
      clearInterval(timer)
    }
  }, [connect, network, peer?.id])
  function selectPeer(next?: Peer, route = folders.get(next?.id || 'host') || 'files', connection?: Status) {
    current.current?.abort()
    current.current = null
    fail('')
    work(false)
    verifiedPeer.current = connection ? next?.id : undefined
    setRemote(connection)
    history.replaceState(null, '', location.pathname + '#/' + route)
    setPeer(next)
  }
  const problem = localError || error
  if (ended || !active || (local && !desk)) {
    return (
      <div className="connect-back">
        {ended ? (
          <section className="connect-box">
            <img src="/brand.png" alt="" />
            <h1>{t('已退出 TailPool', 'TailPool closed')}</h1>
          </section>
        ) : (
          <>
            {peer && <h1>{peer.name}</h1>}
            <DeviceNotice
              device={peer}
              issue={problem ? issue : 'checking'}
              detail={localError || (issue === 'denied' ? problem : undefined)}
              busy={busy}
              retry={() => void connect()}
            />
            {peer && (
              <button className="text-btn" onClick={() => selectPeer()}>
                <ChevronLeft size={16} />
                {t('返回本机', 'This computer')}
              </button>
            )}
          </>
        )}
      </div>
    )
  }
  return (
    <>
      <Drive
        key={base}
        folders={folders}
        status={active}
        lost={error}
        refresh={connect}
        base={base}
        desk={desk}
        peer={peer}
        selectPeer={selectPeer}
      />
      {panel}
    </>
  )
}
function Root() {
  const [language, set] = useState(() => readPreferences().lang)
  const t = useCallback<Translate>((zh, en) => (language === 'en' ? en : zh), [language])
  useEffect(() => {
    function change() {
      set(readPreferences().lang)
    }
    window.addEventListener('pf-language', change)
    return () => window.removeEventListener('pf-language', change)
  }, [])
  return (
    <Language.Provider value={t}>
      <Application />
    </Language.Provider>
  )
}
document.documentElement.dataset.theme = readPreferences().theme
createRoot(document.getElementById('root')!).render(<Root />)
