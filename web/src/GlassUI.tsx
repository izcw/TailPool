import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuItem,
  GlassMenuSeparator,
  GlassMenuSub,
  GlassMenuSubContent,
  GlassMenuSubTrigger,
  GlassMenuTrigger,
} from '@/components/liquid-glass/glass-menu'
import {
  Fragment,
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ReactElement,
  type ButtonHTMLAttributes,
} from 'react'
import {
  LayoutGrid,
  List,
  Plus,
  Ellipsis,
  Broom,
  ArrowDownWideNarrow,
  RefreshCw,
  PanelRight,
  Check,
  type LucideIcon,
} from 'lucide-react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass'
import { GlassTabBar, GlassTabBarPanel } from '@/components/liquid-glass/glass-tab-bar'
import { Switch as GlassSwitch } from '@/components/liquid-glass/controls/Switch'
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogTitle,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogClose,
} from '@/components/liquid-glass/glass-dialog'
import {
  GlassDropdownMenu,
  GlassDropdownMenuTrigger,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
} from '@/components/liquid-glass/glass-dropdown-menu'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import type { MenuAction, Prompt, Translate } from './controls'

type Size = 'sm' | 'md' | 'lg'
const InsideGroup = createContext<'normal' | 'compact' | undefined>(undefined)
export function GlassTools({
  label,
  size = 'md',
  compact,
  className = '',
  children,
}: {
  label: string
  compact?: boolean
  size?: Size
  className?: string
  children: ReactNode
}) {
  return (
    <GlassButtonGroup aria-label={label} size={size} className={className}>
      <InsideGroup.Provider value={compact ? 'compact' : 'normal'}>{children}</InsideGroup.Provider>
    </GlassButtonGroup>
  )
}
export type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  icon: LucideIcon
  size?: number
  glassSize?: Size
}
const widths = { sm: 'w-8', md: 'w-10', lg: 'w-12' }
export function IconButton({ label, icon: Icon, size = 20, glassSize, className = '', ...props }: IconProps) {
  const group = useContext(InsideGroup)
  if (className === 'primary-round') {
    glassSize = glassSize || 'md'
    className = 'bg-blue-600 text-white'
  }
  const attributes = { type: 'button' as const, title: label, 'aria-label': label, ...props }
  if (group)
    return (
      <GlassButtonGroupItem
        {...attributes}
        className={(group === 'compact' ? '!px-2 sm:!px-3 ' : '') + className}
      >
        <Icon aria-hidden />
      </GlassButtonGroupItem>
    )
  if (glassSize)
    return (
      <GlassButton
        asChild
        size={glassSize}
        icon={<Icon aria-hidden />}
        className={`pf-icon ${widths[glassSize]} !px-0 ${className}`}
      >
        <button {...attributes} />
      </GlassButton>
    )
  // Plain glyphs belong to a row or a surface that is already interactive.
  return (
    <button {...attributes} className={'icon-btn ' + className}>
      <Icon size={size} aria-hidden />
    </button>
  )
}
export function RefreshButton({
  label,
  refresh,
  group = false,
  className = '',
  busy = false,
  disabled = false,
}: {
  label: string
  refresh: () => void | Promise<unknown>
  group?: boolean
  className?: string
  busy?: boolean
  disabled?: boolean
}) {
  const [turning, spin] = useState(false)
  const active = busy || turning
  const props = {
    'aria-label': label,
    title: label,
    'aria-busy': active,
    disabled: active || disabled,
    className: ('pf-refresh ' + className + (active ? ' spin' : '')).trim(),
    onClick: async () => {
      if (active || disabled) return
      spin(true)
      try {
        await Promise.allSettled([refresh(), new Promise((resolve) => window.setTimeout(resolve, 750))])
      } finally {
        spin(false)
      }
    },
  }
  return group ? (
    <GlassButtonGroupItem {...props}>
      <RefreshCw aria-hidden />
    </GlassButtonGroupItem>
  ) : (
    <IconButton {...props} label={label} icon={RefreshCw} glassSize="md" />
  )
}

export function TransferTools({
  refresh,
  clear,
  t,
}: {
  refresh: () => void | Promise<unknown>
  clear?: () => void
  t: Translate
}) {
  return (
    <GlassTools label={t('传输记录操作', 'Transfer history actions')} className="pf-history-tools">
      <RefreshButton group label={t('刷新传输状态', 'Refresh transfer status')} refresh={refresh} />
      {clear && <IconButton label={t('清除记录', 'Clear history')} icon={Broom} onClick={clear} />}
    </GlassTools>
  )
}

export function ViewTabs({
  view,
  change,
  t,
}: {
  view: 'grid' | 'list'
  change: (view: 'grid' | 'list') => void
  t: Translate
}) {
  return (
    <GlassButtonGroup size="md" aria-label={t('显示方式', 'View')}>
      {(['grid', 'list'] as const).map((mode) => {
        const label = mode === 'grid' ? t('网格视图', 'Grid view') : t('列表视图', 'List view')
        return (
          <GlassButtonGroupItem
            key={mode}
            title={label}
            aria-label={label}
            aria-pressed={mode === view}
            onClick={() => change(mode)}
          >
            {mode === 'grid' ? <LayoutGrid aria-hidden /> : <List aria-hidden />}
          </GlassButtonGroupItem>
        )
      })}
    </GlassButtonGroup>
  )
}
export function MobileNavigation({
  tabs,
  value,
  go,
  label,
}: {
  tabs: { id: string; name: string; icon: LucideIcon }[]
  value: string
  go: (v: string) => void
  label: string
}) {
  const items = tabs.map(({ id, name, icon: Icon }) => ({
    value: id,
    label: name,
    icon: <Icon aria-hidden strokeWidth={1.6} />,
  }))
  const reselecting = useRef(false)
  const onSelected = (target: EventTarget) =>
    value === 'devices' && !!(target as Element).closest('[role="tab"][aria-selected="true"]')
  return (
    <nav
      className="mobile-tabs"
      aria-label={label}
      onPointerDownCapture={(e) => {
        reselecting.current = onSelected(e.target)
      }}
      onClickCapture={(e) => {
        // GlassTabBar can select on pointerup before Safari sends its click.
        // Only an actual second press should return to the device picker.
        if (onSelected(e.target) && (e.detail === 0 || reselecting.current)) go('devices')
        reselecting.current = false
      }}
    >
      <GlassTabBar
        aria-label={label}
        items={items}
        value={value}
        onValueChange={(tab) => {
          if (tab !== value) go(tab)
        }}
        style={{ width: '100%' }}
      >
        {items.map((item) => (
          <GlassTabBarPanel key={item.value} value={item.value} className="sr-only">
            {item.label}
          </GlassTabBarPanel>
        ))}
      </GlassTabBar>
    </nav>
  )
}
export function SettingSwitch({
  label,
  on,
  change,
  disabled,
}: {
  label: string
  on: boolean
  change: () => void
  disabled?: boolean
}) {
  return (
    <span className="setting-switch">
      <GlassSwitch
        checked={on}
        onChange={(next) => {
          if (next !== on) change()
        }}
        size="md"
        label={label}
        disabled={disabled}
        color="#26bf66"
      />
    </span>
  )
}
export function Question({
  prompt,
  close,
  t,
  inline,
}: {
  inline: boolean
  prompt: Prompt
  close: () => void
  t: Translate
}) {
  return (
    <GlassDialog
      alert
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <GlassDialogContent inline={inline} className="pf-question">
        <GlassDialogTitle>{prompt.title}</GlassDialogTitle>
        <GlassDialogDescription>
          {prompt.path && <strong className="confirm-path">{prompt.path}</strong>}
          {prompt.detail}
        </GlassDialogDescription>
        <GlassDialogFooter>
          <GlassDialogClose>{t('取消', 'Cancel')}</GlassDialogClose>
          <GlassDialogClose
            variant="solid"
            className={prompt.danger ? '!bg-red-600 !text-white' : ''}
            onClick={() => prompt.run()}
          >
            {prompt.accept}
          </GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  )
}
export function useGlassTheme(theme: string) {
  useLayoutEffect(() => {
    const system = matchMedia('(prefers-color-scheme:dark)')
    const apply = () =>
      document.documentElement.classList.toggle(
        'dark',
        theme === 'dark' || (theme === 'auto' && system.matches),
      )
    apply()
    system.addEventListener('change', apply)
    return () => system.removeEventListener('change', apply)
  }, [theme])
}

export function CreateMenu({
  title,
  items,
  search,
}: {
  title: string
  items: MenuAction[]
  search?: ReactElement
}) {
  return (
    <GlassDropdownMenu>
      <GlassButtonGroup size="md" aria-label={title}>
        {search && <GlassButtonGroupItem asChild>{search}</GlassButtonGroupItem>}
        <GlassDropdownMenuTrigger asChild>
          <GlassButtonGroupItem aria-label={title} title={title}>
            <Plus aria-hidden />
          </GlassButtonGroupItem>
        </GlassDropdownMenuTrigger>
      </GlassButtonGroup>
      <GlassDropdownMenuContent align="end" className="!text-sm">
        {items.map(({ icon: Icon, label, run, disabled, danger }) => (
          <GlassDropdownMenuItem key={label} disabled={disabled} destructive={danger} onSelect={run}>
            <Icon aria-hidden />
            {label}
          </GlassDropdownMenuItem>
        ))}
      </GlassDropdownMenuContent>
    </GlassDropdownMenu>
  )
}

export function SettingSelect({
  label,
  value,
  choices,
  change,
  disabled = false,
}: {
  label: string
  value: string
  choices: [string, string][]
  change: (v: string) => void
  disabled?: boolean
}) {
  return (
    <GlassSelect
      className="pf-pref-select !gap-0"
      disabled={disabled}
      label={<span className="sr-only">{label}</span>}
      value={value}
      onValueChange={(v) => {
        if (v !== null && v !== value) change(v)
      }}
      options={choices.map(([value, label]) => ({ value, label }))}
    />
  )
}

// File menus open from a real trigger. Cursor-anchored context menus and
// long-press actions keep their own placement and roving menu navigation.
export function FileTools({
  narrow,
  view,
  change,
  actions,
  refresh,
  sort,
  onSort,
  previewPane,
  onPreviewPane,
  t,
}: {
  narrow: boolean
  view: 'list' | 'grid'
  change: (v: 'list' | 'grid') => void
  actions: MenuAction[]
  refresh?: () => void | Promise<void>
  sort: MenuAction[]
  onSort: (event: React.MouseEvent<HTMLButtonElement>) => void
  previewPane: boolean
  onPreviewPane: () => void
  t: Translate
}) {
  const reload = t('刷新', 'Refresh')
  const more = t('更多', 'More')
  const order = t('排序方式', 'Sort by')
  return (
    <div className="pf-view-tools">
      {!narrow && <ViewTabs view={view} change={change} t={t} />}
      <GlassMenu>
        <GlassButtonGroup size="md" aria-label={t('文件操作', 'File actions')}>
          {refresh && <RefreshButton group className="pf-file-refresh" label={reload} refresh={refresh} />}
          {narrow ? (
            <GlassButtonGroupItem
              aria-label={view === 'list' ? t('网格视图', 'Grid view') : t('列表视图', 'List view')}
              onClick={() => change(view === 'list' ? 'grid' : 'list')}
            >
              {view === 'list' ? <LayoutGrid aria-hidden /> : <List aria-hidden />}
            </GlassButtonGroupItem>
          ) : (
            <GlassButtonGroupItem aria-label={order} title={order} onClick={onSort}>
              <ArrowDownWideNarrow aria-hidden />
            </GlassButtonGroupItem>
          )}
          {(narrow || actions.length > 0) && (
            <GlassMenuTrigger asChild>
              <GlassButtonGroupItem aria-label={more} title={more}>
                <Ellipsis aria-hidden />
              </GlassButtonGroupItem>
            </GlassMenuTrigger>
          )}
          {!narrow && (
            <GlassButtonGroupItem
              aria-label={t('预览栏', 'Preview pane')}
              title={
                previewPane ? t('隐藏预览栏', 'Hide preview pane') : t('显示预览栏', 'Show preview pane')
              }
              aria-pressed={previewPane}
              onClick={onPreviewPane}
            >
              <PanelRight aria-hidden />
            </GlassButtonGroupItem>
          )}
        </GlassButtonGroup>
        <GlassMenuContent align="end" className="!text-sm">
          {actions.map(({ label, group, icon: Icon, disabled, danger, run }) => (
            <Fragment key={label}>
              {group && <GlassMenuSeparator />}
              <GlassMenuItem disabled={disabled} onSelect={run} destructive={danger}>
                <Icon aria-hidden />
                {label}
              </GlassMenuItem>
            </Fragment>
          ))}
          {narrow && (
            <GlassMenuSub>
              <GlassMenuSubTrigger>
                <ArrowDownWideNarrow aria-hidden />
                {order}
              </GlassMenuSubTrigger>
              <GlassMenuSubContent className="!text-sm">
                {sort.map(({ label, active, icon: Icon, run }) => (
                  <GlassMenuItem key={label} onSelect={run}>
                    <Icon aria-hidden />
                    {label}
                    {active && <Check className="ml-auto" aria-hidden />}
                  </GlassMenuItem>
                ))}
              </GlassMenuSubContent>
            </GlassMenuSub>
          )}
        </GlassMenuContent>
      </GlassMenu>
    </div>
  )
}
