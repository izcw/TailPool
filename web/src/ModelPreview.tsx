import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, Orbit, Box } from 'lucide-react'
import type { FileItem } from './model'
import type { FileDetails } from './FileInfo'
import { IconButton, useT } from './controls'
import { FileArt } from './Art'
import type { mountModel } from './modelStage'
import './model-preview.css'

type Stage = Awaited<ReturnType<typeof mountModel>>
type Props = {
  item: FileItem
  compact?: boolean
  onStats: (data: FileDetails) => void
  download?: () => void
}
export function ModelPreview({ item, compact = false, onStats, download }: Props) {
  const t = useT()
  const ref = useRef<HTMLSpanElement>(null)
  const [stage, ready] = useState<Stage>()
  const [playing, toggle] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    const ctrl = new AbortController()
    const host = ref.current!
    function lost() {
      if (ctrl.signal.aborted) return
      ctrl.abort()
      fail('gpu')
    }
    void import('./modelStage')
      .then(async ({ mountModel }) => {
        ctrl.signal.throwIfAborted()
        const view = await mountModel(host, item, compact, ctrl.signal, lost)
        if (ctrl.signal.aborted) return
        ready(view)
        onStats(view.summary)
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) fail(e instanceof Error && e.message ? e.message : 'error')
      })
    return () => ctrl.abort()
  }, [item.id, item.name, item.blob, item.remote, item.changed, item.sample, item.size, compact, onStats])
  if (error && compact)
    return (
      <span className="art-frame">
        <FileArt item={item} />
      </span>
    )
  if (error)
    return (
      <div className="no-preview">
        <FileArt item={item} />
        <p role="status">
          {error === 'external'
            ? t(
                '模型引用了外部资源，请导出为内嵌贴图的 GLB。',
                'This model references external files. Export a self-contained GLB.',
              )
            : error === 'size'
              ? t('模型超过了预览限制。', 'This model exceeds the preview limit.')
              : error === 'gpu'
                ? t(
                    '此模型需要 WebGL 2，请开启硬件加速。',
                    'This model requires WebGL 2. Enable hardware acceleration.',
                  )
                : t(
                    '无法预览此模型，请检查文件格式或连接。',
                    'Unable to preview this model. Check the file and your connection.',
                  )}
        </p>
        <button className="primary-action" onClick={download}>
          {t('下载文件', 'Download file')}
        </button>
      </div>
    )
  return (
    <span
      className={'model-preview' + (compact ? ' compact' : '')}
      data-ready={!!stage}
      data-renderer={stage && (stage.hardware ? 'webgl' : 'svg')}
    >
      <span
        className="model-stage"
        ref={ref}
        aria-label={t(
          '三维模型，拖动旋转，滚轮或双指缩放',
          '3D model. Drag to orbit, scroll or pinch to zoom.',
        )}
        role="img"
      />
      {!stage ? (
        <span className="live-spinner" />
      ) : compact ? (
        <span className="model-indicator glass">
          <Box size={14} />
        </span>
      ) : (
        <span className="model-actions glass">
          <IconButton
            icon={playing ? Pause : stage.summary.animations ? Play : Orbit}
            label={
              playing
                ? t('暂停', 'Pause')
                : stage.summary.animations
                  ? t('播放动画', 'Play animation')
                  : t('自动旋转', 'Auto rotate')
            }
            size={18}
            aria-pressed={playing}
            onClick={() => {
              stage.play(!playing)
              toggle(!playing)
            }}
          />
          <IconButton
            icon={RotateCcw}
            label={t('重置视角', 'Reset view')}
            size={17}
            onClick={() => {
              stage.reset()
              toggle(false)
            }}
          />
        </span>
      )}
    </span>
  )
}
