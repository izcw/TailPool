import { validName } from '../model'
import { ApiError, params, request } from './api'
import { uploadFiles, type UploadReport } from './UploadBatch'

export type Batch = { files: File[]; dirs?: string[]; dest: { id: string; path: string } }
const paths = new WeakMap<File, string>()
function parent(f: File) {
  return paths.get(f) ?? f.webkitRelativePath?.split('/').slice(0, -1).join('/') ?? ''
}
export async function dropped(entries: FileSystemEntry[]) {
  const files: File[] = [],
    dirs: string[] = []
  async function read(entry: FileSystemEntry, prefix: string) {
    if (files.length + dirs.length >= 50000 || prefix.split('/').length > 64 || !validName(entry.name))
      throw new ApiError(400, '目录过大、层级过深或名称无效。')
    if (entry.isFile) {
      const file = await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))
      paths.set(file, prefix)
      files.push(file)
    } else if (entry.isDirectory) {
      const path = [prefix, entry.name].filter(Boolean).join('/')
      dirs.push(path)
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))
        if (!batch.length) break
        for (const child of batch) await read(child, path)
      }
    }
  }
  for (const entry of entries) await read(entry, '')
  return { files, dirs }
}

export async function uploadTree(
  batch: Batch,
  args: Parameters<typeof uploadFiles>,
  pause: () => Promise<void>,
) {
  const [base, dest, files, pairs, signal, progress, record] = args
  const groups = new Map<string, File[]>()
  for (const file of files) {
    const path = parent(file)
    if (!groups.has(path)) groups.set(path, [])
    groups.get(path)!.push(file)
  }
  for (const path of batch.dirs || []) if (!groups.has(path)) groups.set(path, [])
  if (groups.size === 1 && groups.has('')) return uploadFiles(...args)
  const created = new Set<string>()
  const result: UploadReport = { total: 0, completed: 0, cancelled: false, failures: [] }
  for (const [folder, files] of groups) {
    let path = dest.path
    for (const name of folder ? folder.split('/') : []) {
      if (!validName(name)) throw new ApiError(400, '目录名称无效。')
      const next = [path, name].filter(Boolean).join('/')
      if (!created.has(next)) {
        await pause()
        await request(base + 'folder?' + params(dest.id, path, { name }), {}, signal)
        created.add(next)
      }
      path = next
    }
    if (!files.length) continue
    const part = await uploadFiles(
      base,
      { ...dest, path },
      files,
      pairs,
      signal,
      (state) => progress({ ...state, name: [folder, state.name].filter(Boolean).join('/') }),
      (file, res) => record({ ...file, name: [folder, file.name].filter(Boolean).join('/') }, res),
      pause,
    )
    result.total += part.total
    result.completed += part.completed
    result.failures.push(...part.failures)
    if (part.cancelled || part.failures.length) {
      result.cancelled = part.cancelled
      break
    }
  }
  if (!result.total && created.size) result.completed = result.total = created.size
  return result
}
