import { Modal, useT } from '../controls'
import { ApiError, message, sendFile } from './api'
import { pairPhoto, planPhotos } from '../livePhotoPair'

export type Progress = { name: string; value?: number; download?: boolean; position?: string }
export type UploadReport = {
  total: number
  completed: number
  cancelled: boolean
  failures: { name: string; reason: string }[]
}

function fileSpecific(error: unknown) {
  if (!(error instanceof ApiError)) return false
  // Older peers return the same 409 for name conflicts and write failures.
  // Never keep writing after a lost connection, revoked permission or disk error.
  return (
    error.status === 400 ||
    error.status === 413 ||
    (error.status === 409 &&
      (error.code === 'exists' || (!error.code && error.message === '已有同名项目，请换一个名称。')))
  )
}

export async function uploadFiles(
  base: string,
  dest: { id: string; path: string },
  files: File[],
  serverPairs: boolean,
  signal: AbortSignal,
  progress: (state: Progress) => void,
  recorded: (file: { name: string; size: number }, result: Awaited<ReturnType<typeof sendFile>>) => void,
) {
  if (files.length) progress({ name: files[0].name })
  const queue = await planPhotos(files, signal)
  const report: UploadReport = { total: queue.length, completed: 0, cancelled: false, failures: [] }
  for (const [index, { file, movie, name }] of queue.entries()) {
    if (signal.aborted) break
    const position = queue.length === 1 ? undefined : `${index + 1} / ${queue.length}`
    const update = (value: number) => progress({ name, position, value })
    update(0)
    let result, size
    try {
      // An older server can only accept a complete file on its upload route.
      const body = movie && !serverPairs ? await pairPhoto(file, movie, name, signal) : file
      const pair = movie && serverPairs ? { name, movie } : undefined
      result = await sendFile(base, dest.id, dest.path, body, signal, update, pair)
      size = result.size ?? body.size
    } catch (error) {
      if (signal.aborted) break
      report.failures.push({ name, reason: message(error) })
      if (fileSpecific(error)) continue
      break
    }
    recorded({ name, size }, result)
    report.completed++
  }
  report.cancelled = signal.aborted
  return report
}

export function UploadSummary({ report, close }: { report: UploadReport; close: () => void }) {
  const t = useT()
  const { completed, total, failures, cancelled } = report
  const remaining = total - completed - failures.length
  return (
    <Modal
      title={cancelled ? t('上传已取消', 'Upload cancelled') : t('上传结果', 'Upload results')}
      className="upload-summary"
      close={close}
    >
      <div className="sheet-body">
        <p>
          {t(`已上传 ${completed} / ${total} 个文件`, `Uploaded ${completed} of ${total} files`)}
          {remaining > 0 && t(`，${remaining} 个未完成`, `, ${remaining} unfinished`)}
        </p>
        {failures.map(({ name, reason }, i) => (
          <div key={i} className="upload-issue">
            <strong>{name}</strong>
            <small>{reason}</small>
          </div>
        ))}
      </div>
    </Modal>
  )
}
