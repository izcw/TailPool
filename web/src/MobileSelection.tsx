import { GlassButton, GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass'
import { ArrowDownToLine, Copy, Scissors, Send, Star, StarOff, Trash2 } from 'lucide-react'
import { useT } from './controls'
import type { FileItem } from './model'

export function SelectionTitle({
  count,
  items,
  select,
  partial = false,
}: {
  count: number
  items: FileItem[]
  select: (ids: string[] | null) => void
  partial?: boolean
}) {
  const t = useT()
  const all = count > 0 && count === items.length
  return (
    <div className="mobile-title select-title">
      <GlassButton
        size="md"
        disabled={!items.length}
        aria-pressed={all}
        onClick={() => select(all ? [] : items.map((i) => i.id))}
      >
        {all ? t('取消全选', 'Deselect') : partial ? t('选已加载', 'Loaded') : t('全选', 'Select all')}
      </GlassButton>
      <h1 className="truncate" aria-live="polite">
        {t('已选 ' + count + ' 项', count + ' selected')}
      </h1>
      <GlassButton size="md" onClick={() => select(null)}>
        {t('完成', 'Done')}
      </GlassButton>
    </div>
  )
}

export function MobileSelection<T extends FileItem>({
  items,
  favorite,
  download,
  copy,
  cut,
  transfer,
  allowTransfer,
  remove,
  done,
}: {
  items: T[]
  favorite: (items: T[]) => boolean
  download: (items: T[]) => void
  copy: (items: T[]) => void
  cut?: (items: T[]) => boolean
  allowTransfer?: boolean
  transfer: (items: T[]) => void
  remove?: (items: T[]) => void
  done: () => void
}) {
  const t = useT()
  const starred = items.length > 0 && items.every((i) => i.favorite)
  const onlyFiles = items.every((i) => !i.folder)
  const actions = [
    {
      icon: starred ? StarOff : Star,
      label: starred ? t('取消收藏', 'Unstar') : t('收藏', 'Star'),
      run: () => favorite(items) && done(),
    },
    { icon: ArrowDownToLine, label: t('下载', 'Download'), run: () => download(items) },
    {
      icon: Copy,
      label: t('复制', 'Copy'),
      disabled: !onlyFiles,
      run: () => {
        copy(items)
        done()
      },
    },
    { icon: Scissors, label: t('剪切', 'Cut'), disabled: !cut, run: () => cut?.(items) && done() },
    {
      icon: Send,
      label: t('传输', 'Transfer'),
      disabled: !(allowTransfer ?? onlyFiles),
      run: () => transfer(items),
    },
    { icon: Trash2, label: t('删除', 'Delete'), disabled: !remove, run: () => remove?.(items) },
  ]
  return (
    <div className="selection mobile-batch">
      <GlassButtonGroup size="lg" aria-label={t('所选项目', 'Selected items')}>
        {actions.map(({ icon: Icon, label, disabled, run }) => (
          <GlassButtonGroupItem
            key={label}
            aria-label={label}
            title={label}
            disabled={!items.length || disabled}
            onClick={run}
            className={Icon === Trash2 ? 'red' : ''}
          >
            <span className="batch-label">
              <Icon aria-hidden strokeWidth={1.7} />
              <span>{label}</span>
            </span>
          </GlassButtonGroupItem>
        ))}
      </GlassButtonGroup>
    </div>
  )
}
