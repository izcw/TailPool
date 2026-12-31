import { Component, lazy, Suspense, type ReactNode } from 'react'
import type { FileItem } from './model'
import type { FileDetails } from './FileInfo'
import { useT } from './controls'

const Reader = lazy(() => import('./preview/Reader'))

export type PreviewProps = {
  item: FileItem
  compact?: boolean
  onStats?: (info: FileDetails) => void
  download?: () => void
}

// A broken decoder or an interrupted lazy import must not close the viewer
// (or the whole library) and must never remove access to the original.
class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { broken: false }
  static getDerivedStateFromError() {
    return { broken: true }
  }
  render() {
    return this.state.broken ? this.props.fallback : this.props.children
  }
}
export function FilePreview(props: PreviewProps) {
  const t = useT()
  const { item, compact } = props
  const title = t('暂时无法预览', 'Preview unavailable')
  return (
    <Boundary
      key={(item.remote || item.id) + ':' + item.changed}
      fallback={<span className="muted">{title}</span>}
    >
      <Suspense
        fallback={<div className="live-spinner" role="status" aria-label={t('正在加载', 'Loading')} />}
      >
        <Reader {...props} compact={!!compact} />
      </Suspense>
    </Boundary>
  )
}
