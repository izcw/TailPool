export type Machine = 'windows' | 'mac' | 'linux' | 'nas' | 'mini'
export type Badge = 'docs' | 'photos' | 'film' | 'apps' | 'download' | 'music' | 'archive'
export type Device = { id: string; name: string; address: string; machine: Machine; online: boolean }
export type FileItem = {
  id: string
  parent: string
  name: string
  folder: boolean
  changed: number
  badge?: Badge
  readOnly?: boolean
  favorite?: boolean
  folderInfo?: string
  count?: number
  access?: 'read' | 'upload' | 'edit'
  locationName?: string
  size?: number
  remote?: string
  live?: boolean
  motionURL?: string
  sample?: string
  blob?: Blob
  text?: string
}
export type Activity = {
  id: string
  itemId: string
  name: string
  date: number
  type: 'upload' | 'download' | 'copy' | 'move' | 'send'
  place: string
}
export interface Library {
  devices: Device[]
  items: FileItem[]
  recent: string[]
  history: Activity[]
}
export type Sort = 'default' | 'name' | 'date' | 'size'
export type Layout = 'list' | 'grid'
export type Preferences = {
  theme: 'light' | 'dark' | 'auto'
  lang: 'zh' | 'en'
  view?: Layout
  sort: Sort
  systemLanguage?: boolean
  homeList: boolean
  previewPane: boolean
  askWhere: boolean
}
export type Destination = Device | FileItem
export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)
export const ext = (name: string) => (name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : '')
export const isLivePackage = (name: string) => /\.(?:livp|livephoto|live)$/i.test(name)
export const isMotionStill = (name: string) => /\.(?:hei[cf]|hif|jpe?g|jpe|avif)$/i.test(name)
export const isImage = (item: FileItem) =>
  !item.folder &&
  (isMotionStill(item.name) ||
    isLivePackage(item.name) ||
    /^(png|gif|webp|bmp|tiff|tif)$/.test(ext(item.name)))
export const isVideo = (item: FileItem) =>
  !item.folder &&
  /^(mp4|mov|webm|m4v|mkv|avi|3gp|3g2|ogv|mpg|mpeg|m2v|m2ts|mts|wmv|flv|vob|f4v)$/.test(ext(item.name))
export const isAudio = (item: FileItem) =>
  !item.folder &&
  /^(mp3|aac|m4a|wav|flac|ogg|opus|oga|weba|aif|aiff|ac3|alac|mka|wma|amr)$/.test(ext(item.name))
export const isText = (item: FileItem) =>
  !item.folder &&
  (item.size ?? 0) <= 4194304 &&
  (item.text !== undefined ||
    /^(txt|md|markdown|json|xml|css|html|log|csv|yml|yaml|swift|js|ts|sh|py|go|ini)$/.test(ext(item.name)))
export function fileSize(n = 0) {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(n, 1)) / 10))
  const amount = n / 1024 ** i
  return Number(amount.toFixed(amount < 10 && i > 0 ? 1 : 0)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
export function timeString(time: number) {
  const d = new Date(time)
  const p = (x: number) => String(x).padStart(2, '0')
  return (
    [d.getFullYear(), p(d.getMonth() + 1), p(d.getDate())].join('/') +
    ' ' +
    p(d.getHours()) +
    ':' +
    p(d.getMinutes())
  )
}

export const children = (lib: Library, id: string) => lib.items.filter((i) => i.parent === id)
export function ancestors(lib: Library, id: string): Destination[] {
  const path: Destination[] = []
  let current: Destination | undefined =
    lib.items.find((i) => i.id === id) || lib.devices.find((d) => d.id === id)
  while (current && !path.includes(current)) {
    path.unshift(current)
    if ('address' in current) break
    const parentId: string = current.parent
    current = lib.items.find((i) => i.id === parentId) || lib.devices.find((d) => d.id === parentId)
  }
  return path
}
export function deviceOf(lib: Library, id: string) {
  const owner = ancestors(lib, id)[0]
  return owner && 'address' in owner ? owner : undefined
}
export function canWrite(lib: Library, id: string) {
  const chain = ancestors(lib, id)
  return Boolean(
    chain.length && 'address' in chain[0] && chain.every((p) => ('address' in p ? p.online : !p.readOnly)),
  )
}
export function allIn(lib: Library, id: string): FileItem[] {
  return children(lib, id).flatMap((i) => [i, ...(i.folder ? allIn(lib, i.id) : [])])
}
export function topLevel(lib: Library, items: FileItem[]) {
  return items.filter((i) => !ancestors(lib, i.parent).some((p) => items.some((x) => x.id === p.id)))
}
export function canRemove(lib: Library, items: FileItem[]) {
  return (
    items.length > 0 &&
    items.every((i) => canWrite(lib, i.id) && (!i.folder || allIn(lib, i.id).every((c) => !c.readOnly)))
  )
}
export function validName(name: string) {
  return Boolean(
    name.trim() &&
    !/[\x00-\x1f\\/:*?"<>|]/.test(name) &&
    !/[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name) &&
    name.length <= 255,
  )
}
export function occupied(lib: Library, parent: string, name: string, except?: string) {
  return lib.items.some(
    (i) =>
      i.parent === parent &&
      i.id !== except &&
      i.name.normalize().toLowerCase() === name.normalize().toLowerCase(),
  )
}
export function freeName(lib: Library, parent: string, name: string) {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const suffix = dot > 0 ? name.slice(dot) : ''
  let i = 1
  let next = name
  while (occupied(lib, parent, next)) next = base + ' (' + ++i + ')' + suffix
  return next
}
let names: Intl.Collator | undefined
export function sorted(items: FileItem[], by: Sort) {
  if (by === 'default') return [...items]
  return [...items].sort((a, b) => {
    if (a.folder !== b.folder) return a.folder ? -1 : 1
    if (by === 'size') return (b.size || 0) - (a.size || 0)
    if (by === 'date') return b.changed - a.changed
    names ??= new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
    return names.compare(a.name, b.name)
  })
}
export function remove(lib: Library, items: FileItem[]): Library {
  if (!canRemove(lib, items)) return lib
  const ids = new Set(items.flatMap((i) => [i.id, ...allIn(lib, i.id).map((c) => c.id)]))
  return {
    ...lib,
    items: lib.items.filter((i) => !ids.has(i.id)),
    recent: lib.recent.filter((id) => !ids.has(id)),
  }
}
export function forget(lib: Library, id: string): Library {
  const ids = new Set(allIn(lib, id).map((i) => i.id))
  return {
    ...lib,
    devices: lib.devices.filter((d) => d.id !== id),
    items: lib.items.filter((i) => !ids.has(i.id)),
    recent: lib.recent.filter((x) => !ids.has(x)),
    history: lib.history.filter((x) => !ids.has(x.itemId)),
  }
}
export function record(lib: Library, files: FileItem[], type: Activity['type'], place?: string) {
  const events = files.map((i) => ({
    id: uid(),
    itemId: i.id,
    name: i.name,
    type,
    date: Date.now(),
    place:
      place ||
      ancestors(lib, i.parent)
        .map((v) => v.name)
        .join(' / '),
  }))
  return { ...lib, history: [...events, ...lib.history].slice(0, 100) }
}
export function validDestination(
  lib: Library,
  files: FileItem[],
  target: string,
  mode: 'move' | 'copy' | 'send',
) {
  const path = ancestors(lib, target)
  const end = path.at(-1)
  return Boolean(
    end &&
    ('address' in end || end.folder) &&
    canWrite(lib, target) &&
    files.length &&
    (mode !== 'move' || canRemove(lib, files)) &&
    (mode !== 'send' ||
      (!('address' in end) &&
        files.every(
          (f) => !f.folder && deviceOf(lib, f.id)?.id !== path[0].id && !occupied(lib, target, f.name),
        ))) &&
    files.every(
      (f) =>
        deviceOf(lib, f.id)?.online &&
        !path.some((p) => p.id === f.id) &&
        (mode !== 'move' || f.parent !== target),
    ),
  )
}
// A demo transfer is one immutable tree update. A network adapter must wait for
// verification at the destination before removing any source data.
export function relocate(
  lib: Library,
  files: FileItem[],
  target: string,
  mode: 'copy' | 'move' | 'send',
): Library {
  const roots = topLevel(lib, files)
  if (!validDestination(lib, roots, target, mode)) return lib
  const result = { ...lib, items: [...lib.items] }
  function duplicate(i: FileItem, parent: string, name: string): FileItem {
    const next = { ...i, name, parent, id: uid(), favorite: false, readOnly: false }
    result.items.push(next)
    if (i.folder) for (const child of children(lib, i.id)) duplicate(child, next.id, child.name)
    return next
  }
  const saved = roots.map((f) => {
    const name = freeName(result, target, f.name)
    if (mode !== 'move') return duplicate(f, target, name)
    const next = { ...f, name, parent: target }
    result.items = result.items.map((i) => (i.id === f.id ? next : i))
    return next
  })
  return record(result, saved, mode)
}
