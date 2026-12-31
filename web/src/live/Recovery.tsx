import { useEffect, useState, useMemo } from 'react'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassButton } from '@/components/liquid-glass'
import { History, ArchiveRestore, Search } from 'lucide-react'
import { Modal, useT } from '../controls'
import { validName } from '../model'
import { TrashRows, originalPath, type Entry } from './TrashRows'
import { type DriveShare, message, params, request } from './api'
import './recovery.css'

export type Location = { root: string; path: string; name?: string }
type Diff = { current: string; before: string; tag: string }
type Props = {
  device: string
  shares: (DriveShare & { path?: string })[]
  refresh: () => void
  base: string
  location: Location
} & ({ inline: true; close?: never } | { inline?: false; close: () => void })
export function restoreURL(
  base: string,
  root: string,
  b: Pick<Entry, 'parent' | 'key' | 'revision' | 'name'>,
  extra: Record<string, string> = {},
  op = 'restore',
) {
  return (
    base + op + '?' + params(root, b.parent, { name: b.name, key: b.key, revision: b.revision, ...extra })
  )
}

export function Recovery({
  inline,
  device,
  shares,
  base,
  location: { root, path, name },
  close,
  refresh,
}: Props) {
  const t = useT()
  const [versions, tab] = useState(!!name)
  const [data, set] = useState<{ items: Entry[]; limited: boolean }>()
  const [error, fail] = useState('')
  const [row, pick] = useState<Entry>()
  const [diff, compare] = useState<Diff>()
  const [busy, lock] = useState(false)
  const [as, rename] = useState('')
  const [query, search] = useState('')
  const [limit, showMore] = useState(80)
  const [epoch, load] = useState(0)
  const [notice, notify] = useState('')
  const sources = JSON.stringify(
    shares
      .filter((s) => s.edit && s.upload && s.available !== false && (!root || s.id === root))
      .map((s) => [s.id, s.name, s.path || '/' + s.name]),
  )
  useEffect(() => {
    const c = new AbortController()
    const pending: [string, string, string][] = JSON.parse(sources)
    const result: NonNullable<typeof data> = { items: [], limited: false }
    async function read() {
      while (pending.length && !c.signal.aborted) {
        const [id, label, directory] = pending.shift()!
        try {
          const page = await request<NonNullable<typeof data>>(
            base + 'recovery?' + params(id, path, name ? { name } : { deep: '1' }),
            undefined,
            c.signal,
          )
          result.limited ||= page.limited
          result.items.push(
            ...page.items.map((item) => ({ ...item, root: id, share: label, directory, device })),
          )
        } catch (e) {
          if (!c.signal.aborted) fail(label + ' · ' + message(e))
        }
      }
    }
    void Promise.all([read(), read()]).then(() => {
      if (c.signal.aborted) return
      result.items.sort((a, b) => b.at - a.at)
      set(result)
    })
    return () => c.abort()
  }, [sources, path, name, epoch, base, device])
  function clear() {
    pick(undefined)
    compare(undefined)
    fail('')
    rename('')
  }
  async function inspect(b: Entry) {
    clear()
    notify('')
    pick(b)
    rename(b.name)
    if (!b.previous) return
    lock(true)
    try {
      compare(await request<Diff>(restoreURL(base, b.root, b, {}, 'version')))
    } catch {
      fail(t('无法对比当前文件。可以另存为副本。', 'Comparison unavailable. You can recover a copy.'))
    } finally {
      lock(false)
    }
  }
  async function restore(b: Entry, rollback: boolean) {
    if (busy) return
    lock(true)
    fail('')
    try {
      await request(
        restoreURL(base, b.root, b, rollback ? { rollback: '1' } : { as }),
        {},
        undefined,
        rollback ? diff?.tag : undefined,
      )
      clear()
      refresh()
      set(undefined)
      load((n) => n + 1)
      notify(t('已恢复', 'Restored'))
    } catch (e) {
      fail(message(e))
    } finally {
      lock(false)
    }
  }
  const matches = useMemo(() => {
    const needle = query.trim().replaceAll('\\', '/').toLowerCase()
    return data?.items.filter(
      (b) =>
        b.previous === versions &&
        (!needle ||
          (b.device + ' ' + b.share + ' ' + originalPath(b).replaceAll('\\', '/'))
            .toLowerCase()
            .includes(needle)),
    )
  }, [data, versions, query])
  const entries = useMemo(() => matches?.slice(0, limit), [matches, limit])
  const body = (
    <div className="sheet-body recovery-body">
      {!row && (
        <>
          <div className="recovery-tools">
            {!name && (
              <div className="tp-buttons">
                <GlassButton
                  material={!versions ? 'tinted' : 'clear'}
                  aria-pressed={!versions}
                  onClick={() => {
                    showMore(80)
                    tab(false)
                  }}
                >
                  <ArchiveRestore size={16} />
                  {t('已删除', 'Deleted')}
                </GlassButton>
                <GlassButton
                  material={versions ? 'tinted' : 'clear'}
                  aria-pressed={versions}
                  onClick={() => {
                    showMore(80)
                    tab(true)
                  }}
                >
                  <History size={16} />
                  {t('历史版本', 'Versions')}
                </GlassButton>
              </div>
            )}
            <GlassInput
              type="search"
              size="lg"
              className="pf-field recovery-search"
              start={<Search size={18} />}
              aria-label={t('搜索回收站', 'Search trash')}
              clearLabel={t('清空搜索', 'Clear search')}
              value={query}
              placeholder={t('搜索文件、设备或路径', 'Search files, devices or paths')}
              onValueChange={(value) => {
                showMore(80)
                search(value)
              }}
            />
          </div>
          <div className="recovery-list" key={String(versions) + query}>
            {notice && <small role="status">{notice}</small>}
            {data?.limited && (
              <small>
                {t(
                  '这里只显示部分结果，可进入子目录查看。',
                  'Partial results. Open a subfolder to narrow the search.',
                )}
              </small>
            )}
            {!data && !error && <small>{t('正在查找…', 'Searching…')}</small>}
            {entries?.length === 0 && <small>{t('暂无记录', 'No entries')}</small>}
            {!versions && entries && (
              <TrashRows
                key={query}
                base={base}
                entries={entries}
                restore={inspect}
                loadMore={
                  matches && matches.length > limit ? (
                    <GlassButton onClick={() => showMore(limit + 80)}>
                      {t('加载更多', 'Load more')}
                    </GlassButton>
                  ) : null
                }
              />
            )}
            {versions &&
              entries?.map((b) => (
                <GlassButton
                  className="tp-row"
                  pull={false}
                  key={b.root + b.key + b.parent}
                  onClick={() => void inspect(b)}
                >
                  <span>
                    <strong>{b.name}</strong>
                    <small>
                      {b.device} · {new Date(b.at).toLocaleString()}
                      <bdi className="trash-path">{originalPath(b)}</bdi>
                    </small>
                  </span>
                  <History size={18} />
                </GlassButton>
              ))}
            {versions && matches && matches.length > limit && (
              <GlassButton onClick={() => showMore(limit + 80)}>{t('加载更多', 'Load more')}</GlassButton>
            )}
          </div>
        </>
      )}
      {row && (
        <div className="recovery-list">
          <small>
            {row.device} · {originalPath(row)} · {new Date(row.at).toLocaleString()}
          </small>
          {diff && (
            <>
              <div className="tp-compare">
                {[
                  [t('历史版本', 'Earlier'), diff.before],
                  [t('当前版本', 'Current'), diff.current],
                ].map(([label, value]) => (
                  <div key={label}>
                    <strong>{label}</strong>
                    <pre>{value}</pre>
                  </div>
                ))}
              </div>
              <small>
                {t(
                  '回滚会先备份当前版本。比较后发生的更改会阻止回滚。',
                  'The current file is backed up first. Newer edits will block rollback.',
                )}
              </small>
            </>
          )}
          {!diff && (
            <>
              <label htmlFor="tp-as">
                {t('恢复名称 · 不会覆盖同名项目', 'Restore as · existing items are never replaced')}
              </label>
              <GlassInput id="tp-as" className="pf-field" size="lg" value={as} onValueChange={rename} />
            </>
          )}
          <div className="tp-buttons">
            <GlassButton disabled={busy} onClick={clear}>
              {t('返回', 'Back')}
            </GlassButton>
            <GlassButton
              material="tinted"
              className="primary"
              disabled={busy || (!diff && !validName(as))}
              onClick={() => void restore(row, !!diff)}
            >
              {diff ? t('确认回滚', 'Restore version') : t('恢复', 'Restore')}
            </GlassButton>
          </div>
        </div>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  )
  if (inline)
    return (
      <section className="restore-sheet trash-page" aria-label={t('回收站', 'Trash')}>
        {body}
      </section>
    )
  return (
    <Modal
      title={versions ? t('历史版本', 'Version history') : t('回收站', 'Trash')}
      subtitle={name}
      close={() => {
        if (!busy) close()
      }}
      className="restore-sheet"
    >
      {body}
    </Modal>
  )
}
export function BatchRename({
  names,
  submit,
  close,
}: {
  names: string[]
  submit: (values: string[]) => Promise<void>
  close: () => void
}) {
  const t = useT()
  const [name, type] = useState('')
  const [busy, lock] = useState(false)
  const [error, fail] = useState('')
  const values = names.map((n) => name + n)
  return (
    <Modal
      title={t('批量重命名', 'Rename items')}
      close={() => {
        if (!busy) close()
      }}
    >
      <form
        className="sheet-body tp-panes"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          lock(true)
          try {
            await submit(values)
          } catch (e) {
            fail(message(e))
          } finally {
            lock(false)
          }
        }}
      >
        <label htmlFor="tp-rename">{t('添加统一前缀', 'Add a prefix')}</label>
        <input
          autoFocus
          id="tp-rename"
          value={name}
          onChange={(e) => type(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
        <small>
          {values.slice(0, 5).join('、')}
          {values.length > 5 ? '…' : ''}
        </small>
        {error && <small role="alert">{error}</small>}
        <button type="submit" disabled={busy || !name || !values.every(validName)}>
          {t('确认重命名', 'Rename')}
        </button>
      </form>
    </Modal>
  )
}
