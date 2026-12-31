import { get, set } from 'idb-keyval'
import { useEffect, useState } from 'react'
import {
  allIn,
  children,
  isLivePackage,
  isMotionStill,
  isImage,
  isVideo,
  isAudio,
  ext,
  deviceOf,
} from './model'
import type { FileItem, Library, Preferences } from './model'
import { initialLibrary, assets } from './fixtures'

// The single-file build embeds the same media as the web preview. Keep URLs
// out of IndexedDB so that importing and editing files work in either build.
const packaged: Record<string, string> =
  import.meta.env.MODE === 'portable'
    ? JSON.parse(document.getElementById('embedded-assets')!.textContent!)
    : {}
export function assetURL(path: string) {
  return packaged[path] ?? path
}

const storeName = 'privatefiles:preview:v1'
export async function readLibrary() {
  try {
    const lib = await get<Library>(storeName)
    // Refresh bundled asset metadata without discarding edits from earlier previews.
    if (lib)
      for (const file of lib.items) {
        if (!file.sample?.startsWith('/samples/')) continue
        const key = file.sample.slice('/samples/'.length) as keyof typeof assets
        if (Object.hasOwn(assets, key)) file.size = assets[key]
      }
    return { lib: lib ?? initialLibrary(), stored: true }
  } catch {
    return { lib: initialLibrary(), stored: false }
  }
}
export const saveLibrary = (lib: Library) => set(storeName, lib)
export const defaultPrefs: Preferences = {
  lang: 'zh',
  theme: 'auto',
  homeList: false,
  previewPane: false,
  sort: 'default',
  askWhere: false,
}
export function readPreferences(): Preferences {
  try {
    const p = { ...defaultPrefs, ...JSON.parse(localStorage.getItem('pf.settings') || '{}') }
    if (p.systemLanguage) p.lang = navigator.language.startsWith('zh') ? 'zh' : 'en'
    return p
  } catch {
    return defaultPrefs
  }
}

function useBlobURL(blob?: Blob, part: 'cover' | 'motion' | 'file' = 'file') {
  const [source, change] = useState<{ file: Blob; url: string; part: string }>()
  useEffect(() => {
    if (!blob) return
    const ctrl = new AbortController()
    let url = ''
    const show = (asset?: Blob) => {
      if (ctrl.signal.aborted) return
      if (asset) url = URL.createObjectURL(asset)
      // A broken photo package uses the same fallback as a damaged JPEG.
      change({ file: blob, part, url: url || (part === 'cover' ? 'data:,' : '') })
    }
    if (part === 'file') show(blob)
    else
      void import('./livePhotoFile')
        .then((m) => m.photoPart(blob, part, ctrl.signal))
        .then(show, () => show())
    return () => {
      ctrl.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [blob, part])
  return source?.file === blob && source?.part === part ? source.url : ''
}

export function useSource(item?: FileItem) {
  const source = useBlobURL(item?.blob, item && isLivePackage(item.name) ? 'cover' : 'file')
  return item?.remote || (item?.sample ? assetURL(item.sample) : item?.blob ? source : '')
}

export function useLocalMotion(item?: FileItem, companion?: FileItem) {
  const movie = useSource(companion)
  const blob =
    !companion && item && !item.remote && (isLivePackage(item.name) || isMotionStill(item.name))
      ? item.blob
      : undefined
  const embedded = useBlobURL(blob, 'motion')
  return movie || embedded
}

export function isFileRoute(path: string) {
  return /^\/api\/(?:library\/[A-Za-z0-9_-]+\/)?(?:clip-)?file\?/.test(path)
}

export async function content(file: FileItem, signal?: AbortSignal): Promise<Blob> {
  if (file.remote && isFileRoute(file.remote)) {
    const response = await fetch(file.remote, { signal, redirect: 'error' })
    if (!response.ok) throw Error('Read failed')
    const blob = await response.blob()
    if (file.size !== undefined && blob.size !== file.size) throw Error('File changed')
    return blob
  }
  if (file.blob) return file.blob
  if (file.text !== undefined) return new Blob([file.text], { type: 'text/plain;charset=utf-8' })
  if (!file.sample || !file.sample.startsWith('/samples/')) throw Error('Invalid file')
  const response = await fetch(assetURL(file.sample), { signal })
  if (!response.ok) throw Error('Read failed')
  const blob = await response.blob()
  if (file.size !== blob.size) throw Error('Incomplete file')
  return blob
}

export function previewKind(file: FileItem) {
  if (isImage(file)) return 'image'
  if (isVideo(file)) return 'video'
  if (isAudio(file)) return 'audio'
  if (!file.folder && ext(file.name) === 'pdf') return 'pdf'
  if (!file.folder && /^(glb|gltf|obj|stl|ply)$/.test(ext(file.name))) return 'model'
  return 'other'
}

export async function bundle(library: Library, files: FileItem[]) {
  if (!files.length || files.some((f) => !deviceOf(library, f.id)?.online)) throw Error('Unavailable')
  if (files.length === 1 && !files[0].folder) return content(files[0])
  const total = files.flatMap((f) => [f, ...allIn(library, f.id)]).reduce((sum, i) => sum + (i.size || 0), 0)
  if (total > 256 * 1024 ** 2) throw Error('Too large')
  const { zip } = await import('fflate')
  const tree: Record<string, Uint8Array> = Object.create(null)
  const names = new Set<string>()
  async function pack(file: FileItem, at = '') {
    let path = at + file.name
    let count = 1
    while (names.has(path)) path = at + ++count + '-' + file.name
    names.add(path)
    if (file.folder) {
      const contents = children(library, file.id)
      if (!contents.length) tree[path + '/'] = new Uint8Array(0)
      for (const child of contents) await pack(child, path + '/')
    } else tree[path] = new Uint8Array(await (await content(file)).arrayBuffer())
  }
  for (const file of files) await pack(file)
  return new Promise<Blob>((resolve, reject) =>
    zip(tree, { level: 0 }, (err, data) => {
      if (err) reject(err)
      else resolve(new Blob([new Uint8Array(data)], { type: 'application/zip' }))
    }),
  )
}

type SavePicker = (opts: { suggestedName: string }) => Promise<FileSystemFileHandle>
export const savePicker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker?.bind(
  window,
)

export async function download(library: Library, items: FileItem[], ask: boolean) {
  const name = items.length > 1 ? 'TailPool.zip' : items[0].name + (items[0].folder ? '.zip' : '')
  const handle = ask && savePicker ? await savePicker({ suggestedName: name }) : null
  const blob = await bundle(library, items)
  if (handle) {
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
    return
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}
