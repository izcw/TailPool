import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { GlassCard } from '@/components/liquid-glass'
import { ArrowDown, ArrowUp, RefreshCw } from 'lucide-react'
import { IconButton, Modal, useT } from './controls'
import { ApiError, request } from './live/api'
import { fileSize } from './model'

type Capacity = { used: number; total: number }
type Sample = {
  at: number
  threads: number
  cpu: number | null
  gpu: number | null
  memory: Capacity | null
  disk: Capacity | null
  network: { receive: number; send: number } | null
}

function percent(c?: Capacity | null) {
  return c && c.total > 0 ? Math.min(100, Math.max(0, (100 * c.used) / c.total)) : null
}

function Meter({
  title,
  value,
  capacity,
  samples,
  threads,
  tone,
}: {
  title: string
  value?: number | null
  capacity?: Capacity | null
  samples?: (number | null)[]
  threads?: number
  tone: string
}) {
  const t = useT()
  const bytes = tone === 'memory' ? capacity?.used : undefined
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const [open, show] = useState(false)
  // Popovers use the browser's top layer. A monitor in a small mobile sheet
  // can extend above the sheet without scrolling it or covering the trigger.
  useLayoutEffect(() => {
    const panel = popup.current,
      button = trigger.current
    if (!open || !panel || !button) return
    function place() {
      if (!panel || !button) return
      const box = button.getBoundingClientRect()
      const { width, height } = panel.getBoundingClientRect()
      const x = box.left + (box.width - width) / 2
      const sheetTop = button.closest('.monitor-sheet')?.getBoundingClientRect().top
      const top = sheetTop && sheetTop > height + 20 ? sheetTop : box.top
      const y = top >= height + 18 ? top - height - 9 : box.bottom + 9
      panel.style.left = Math.max(8, Math.min(x, document.documentElement.clientWidth - width - 8)) + 'px'
      panel.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + 'px'
      panel.style.visibility = 'visible'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    observer.observe(button)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      panel.style.visibility = ''
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])
  const known = value != null && Number.isFinite(value)
  const pct = known ? Math.max(0, Math.min(100, value)) : 0
  const amount = bytes === undefined ? undefined : bytes / 1024 ** 3
  const label = !known
    ? '—'
    : amount !== undefined
      ? amount.toFixed(amount < 10 ? 2 : amount < 100 ? 1 : 0)
      : +pct.toFixed(1) + '%'
  const readings = samples?.filter((v): v is number => v != null && Number.isFinite(v) && v >= 0) || []
  const figures: [string, string][] = []
  if (capacity && capacity.total > 0) {
    figures.push(
      [t('已用', 'Used'), fileSize(capacity.used)],
      [t('可用', 'Available'), fileSize(Math.max(capacity.total - capacity.used, 0))],
      [t('总容量', 'Total'), fileSize(capacity.total)],
    )
  }
  if (threads) figures.push([t('逻辑处理器', 'Logical processors'), String(threads)])
  if (readings.length > 1) {
    figures.push(
      [
        t('近期平均', 'Recent average'),
        +(readings.reduce((a, b) => a + b, 0) / readings.length).toFixed(1) + '%',
      ],
      [t('近期峰值', 'Recent peak'), +Math.max(...readings).toFixed(1) + '%'],
    )
  }
  return (
    <div className={'resource-tile ' + tone}>
      <button
        ref={trigger}
        type="button"
        className="meter-trigger"
        popoverTarget={id}
        aria-expanded={open}
        aria-label={title + ' · ' + t('使用详情', 'Usage details')}
      >
        <span
          className="resource-gauge"
          role={known ? 'meter' : 'img'}
          aria-label={title + (known ? '' : ' —')}
          aria-valuemin={known ? 0 : undefined}
          aria-valuemax={known ? 100 : undefined}
          aria-valuenow={known ? pct : undefined}
          aria-valuetext={known && amount !== undefined ? label + ' GB' : undefined}
        >
          <svg viewBox="0 0 100 100" aria-hidden>
            <circle className="meter-track" r="44" cx="50" cy="50" />
            <circle
              className="meter-fill"
              r="44"
              cx="50"
              cy="50"
              pathLength="100"
              strokeDasharray="100"
              strokeDashoffset={100 - pct}
              transform="rotate(-90 50 50)"
              opacity={pct ? 1 : 0}
            />
          </svg>
          <span>
            {label}
            {known && amount !== undefined && <small>GB</small>}
          </span>
        </span>
        <span className="meter-label">{title}</span>
      </button>
      <div
        id={id}
        ref={popup}
        className="meter-popup"
        popover="auto"
        role="group"
        aria-label={title}
        onToggle={(event) => show(event.currentTarget.matches(':popover-open'))}
      >
        {open && (
          <GlassCard className="meter-facts rounded-2xl">
            <div>
              <strong>{title}</strong>
              <b>{known ? +pct.toFixed(1) + '%' : t('暂无数据', 'Unavailable')}</b>
            </div>
            {figures.length > 0 && (
              <dl>
                {figures.map(([key, n]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{n}</dd>
                  </div>
                ))}
              </dl>
            )}
            {known && !figures.length && <small>{t('当前使用率', 'Current usage')}</small>}
          </GlassCard>
        )}
      </div>
    </div>
  )
}

type NetworkSample = { at: number; receive: number; send: number }
const historyMs = 60_000
function Trend({ values }: { values: NetworkSample[] }) {
  const t = useT()
  const [seek, inspect] = useState<number>()
  const first = values[0],
    last = values.at(-1)
  const duration = first && last ? last.at - first.at : 0
  const max = Math.max(1, ...values.flatMap((v) => [v.receive, v.send]))
  const x = (v: NetworkSample) => (duration ? 3 + (138 * (v.at - first.at)) / duration : 141)
  const y = (n: number) => 43 - (38 * n) / max
  const chosen =
    seek !== undefined && values.length
      ? values.reduce((a, b) => (Math.abs(x(a) - seek) <= Math.abs(x(b) - seek) ? a : b))
      : undefined
  const describe = (v: NetworkSample) =>
    new Date(v.at).toTimeString().slice(0, 8) +
    ' · ↓ ' +
    fileSize(v.receive) +
    '/s  ↑ ' +
    fileSize(v.send) +
    '/s'
  const label =
    t('网络速率', 'Network speed') +
    (last
      ? ' · ' +
        t('下载', 'Download') +
        ' ' +
        fileSize(last.receive) +
        '/s · ' +
        t('上传', 'Upload') +
        ' ' +
        fileSize(last.send) +
        '/s'
      : '')
  return (
    <div className="network-chart">
      <svg
        className="throughput-trend"
        viewBox="0 0 144 48"
        role="img"
        aria-label={label}
        preserveAspectRatio="none"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          inspect(((e.clientX - r.left) * 144) / r.width)
        }}
        onPointerLeave={() => inspect(undefined)}
        onPointerCancel={() => inspect(undefined)}
      >
        <path
          className="chart-grid"
          d="M3 5H141M3 24H141M37.5 5V43M72 5V43M106.5 5V43"
          fill="none"
          strokeWidth=".7"
          strokeDasharray="2 3"
        />
        <path className="chart-axis" d="M3 43H141" fill="none" />
        {(['receive', 'send'] as const).map((key) => {
          const path = values.map((v, i) => (i ? 'L' : 'M') + x(v) + ' ' + y(v[key])).join('')
          return (
            <g key={key} className={'net-' + key}>
              {values.length > 1 && (
                <>
                  <path d={path + 'L141 43H3Z'} fill="currentColor" opacity=".095" />
                  <path
                    d={path}
                    stroke="currentColor"
                    fill="none"
                    strokeWidth="1.65"
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={
                      key === 'send' && values.every((v) => v.send === v.receive) ? '4 5' : undefined
                    }
                  />
                </>
              )}
            </g>
          )
        })}
        {chosen && <path className="chart-axis" d={'M' + x(chosen) + ' 2V45'} strokeDasharray="2 2" />}
      </svg>
      {last &&
        (['receive', 'send'] as const).map((key) => (
          <i
            key={key}
            className={'net-point net-' + key + (chosen ? ' inspecting' : '')}
            aria-hidden
            style={{
              left: (x(chosen || last) / 144) * 100 + '%',
              top: (y((chosen || last)[key]) / 48) * 100 + '%',
            }}
          />
        ))}
      {chosen && (
        <small className="net-reading" aria-hidden>
          {describe(chosen)}
        </small>
      )}
    </div>
  )
}

// Offline preview only. Live devices start with an empty chart and never
// substitute sample values for unavailable metrics.
function exampleSequence(sample: Sample): Sample[] {
  const down = [
    1.7, 2.1, 1.9, 3, 2.7, 1.5, 2.2, 3.4, 2.6, 2.3, 3.6, 4.9, 3.1, 3.6, 1.8, 2.1, 1.7, 3.2, 3.5, 2.8, 2.45,
    2.8, 1.6, 2, 3.8, 4.2, 4.5, 4.1, 2.4, 1.2, 1.5, 2.2, 3.6, 3, 2.9, 2.2, 1.5, 1.2, 2.4, 3.1,
  ]
  const up = [
    0.4, 0.7, 0.4, 1, 0.7, 0.5, 0.9, 1.3, 0.8, 0.5, 0.9, 1.6, 1.1, 1.2, 0.6, 0.8, 0.6, 0.7, 1.1, 0.5, 0.4,
    0.6, 0.9, 0.3, 0.5, 0.9, 1.2, 1, 0.46, 0.39, 0.5, 0.7, 1.2, 0.76, 0.42, 1.2, 0.4, 0.45, 0.5, 0.6,
  ]
  return down.map((value, i) => ({
    ...sample,
    at: Date.now() - (down.length - 1 - i) * 1000,
    network: i === down.length - 1 ? sample.network : { receive: value * 1048576, send: up[i] * 1048576 },
  }))
}

// Monitors unmount while browsing. Keep a bounded, per-device copy so the
// first frame on return has data even before the history request completes.
const recentSamples = new Map<string, { list: Sample[]; when: number }>()
function recentFor(base?: string) {
  const entry = base && recentSamples.get(base)
  return entry && Date.now() - entry.when < historyMs ? entry.list : []
}

function Metrics({ base, demo, close }: { base?: string; demo?: Sample; close?: () => void }) {
  const t = useT()
  const [samples, set] = useState<Sample[]>(() => (demo ? exampleSequence(demo) : recentFor(base)))
  const [error, fail] = useState<'offline' | 'version'>()
  const [attempt, retry] = useState(0)
  const current = samples.at(-1)
  useEffect(() => {
    if (!base) return
    let hydrate = true
    let timer = 0
    let controller: AbortController | undefined
    const pause = () => {
      clearTimeout(timer)
      controller?.abort()
      controller = undefined
    }
    async function pull() {
      if (!base || document.hidden || controller) return
      const ctrl = (controller = new AbortController())
      const deadline = window.setTimeout(() => ctrl.abort(), 7000)
      let next = 1000
      try {
        const { history, ...sample } = await request<Sample & { history?: Sample[] }>(
          base + 'resources?history=' + (hydrate ? '1' : '0'),
          undefined,
          ctrl.signal,
        )
        if (controller !== ctrl) return
        if (!Number.isFinite(sample.at)) throw new Error('Invalid sample')
        fail(undefined)
        const prior = Array.isArray(history) ? history : recentFor(base)
        const list = [
          ...prior.filter((s) => s.at < sample.at && s.at >= sample.at - historyMs).slice(-60),
          sample,
        ]
        recentSamples.delete(base)
        if (recentSamples.size >= 12) recentSamples.delete(recentSamples.keys().next().value!)
        recentSamples.set(base, { list, when: Date.now() })
        set(list)
        hydrate = false
        if (!attempt && sample.cpu == null && sample.network == null) next = 1300
      } catch (e) {
        if (controller !== ctrl) return
        hydrate = true
        const old = e instanceof ApiError && (e.status === 404 || e.status === 405)
        if (e instanceof ApiError && [401, 403, 404, 405].includes(e.status)) {
          recentSamples.delete(base)
          set([])
        }
        fail(old ? 'version' : 'offline')
        next = old ? 60000 : 9000
      } finally {
        clearTimeout(deadline)
        if (controller === ctrl) {
          controller = undefined
          timer = window.setTimeout(pull, next)
        }
      }
    }
    function resume() {
      hydrate = true
      pause()
      if (!document.hidden) void pull()
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    void pull()
    return () => {
      pause()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
    }
  }, [base, attempt])
  const gpu = current?.gpu
  const hasGPU = typeof gpu === 'number' && Number.isFinite(gpu) && gpu >= 0
  const net = current?.network
  const status =
    error === 'version'
      ? t('请更新此设备上的 TailPool', 'Update TailPool on this device')
      : error
        ? t('暂时无法获取', 'Unavailable')
        : demo
          ? t('示例数据', 'Sample data')
          : current
            ? new Date(current.at).toTimeString().slice(0, 8)
            : t('正在读取…', 'Loading…')
  const stamp = <span className={'monitor-status' + (demo || error ? ' notice' : '')}>{status}</span>
  return (
    <section
      className="resource-monitor"
      aria-label={t('资源监控', 'Resource monitor')}
      aria-busy={!current && !error}
    >
      <div className={close ? 'monitor-mobile' : 'monitor-layout'}>
        {!close && (
          <div className="monitor-caption">
            <h2>{t('资源监控', 'Resource monitor')}</h2>
            {stamp}
          </div>
        )}
        <div className="monitor-stamp">
          <div className="network-rates" aria-label={t('网络速率', 'Network')}>
            <Trend values={samples.flatMap((v) => (v.network ? [{ at: v.at, ...v.network }] : []))} />
            <span title={t('接收', 'Receive')}>
              <ArrowDown size={14} aria-label={t('接收', 'Receive')} />
              {net ? fileSize(net.receive) + '/s' : '—'}
            </span>
            <span title={t('发送', 'Send')}>
              <ArrowUp size={14} aria-label={t('发送', 'Send')} />
              {net ? fileSize(net.send) + '/s' : '—'}
            </span>
          </div>
          {close && stamp}
          {base && (
            <IconButton
              icon={RefreshCw}
              size={14}
              label={t('刷新资源监控', 'Refresh resources')}
              onClick={() => retry((n) => n + 1)}
            />
          )}
        </div>
        <div className={hasGPU ? 'resource-tiles' : 'resource-tiles without-gpu'}>
          <Meter
            title="CPU"
            value={current?.cpu}
            threads={current?.threads}
            samples={samples.map((s) => s.cpu)}
            tone="compute"
          />
          <Meter
            title={t('内存', 'Memory')}
            value={percent(current?.memory)}
            capacity={current?.memory}
            tone="memory"
          />
          {hasGPU && (
            <Meter title="GPU" value={current?.gpu} samples={samples.map((s) => s.gpu)} tone="graphics" />
          )}
          <Meter
            title={t('系统盘', 'System disk')}
            value={percent(current?.disk)}
            capacity={current?.disk}
            tone="disk"
          />
        </div>
      </div>
    </section>
  )
}

export function ServerResources({ base, close }: { base?: string; close?: () => void }) {
  const t = useT()
  const data = (
    <Metrics
      key={base}
      base={base}
      close={close}
      demo={
        base
          ? undefined
          : {
              at: 0,
              cpu: 20,
              gpu: 55,
              threads: 16,
              memory: { used: 13797582438, total: 34359738368 },
              disk: { used: 307090161664, total: 549755813888 },
              network: { receive: 2936013, send: 526336 },
            }
      }
    />
  )
  return close ? (
    <Modal title={t('资源监控', 'Resource monitor')} className="monitor-sheet" close={close}>
      <div className="sheet-body">{data}</div>
    </Modal>
  ) : (
    data
  )
}
