import { ActionSheetIOS } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import * as Documents from 'expo-document-picker'
import { File, FileMode, Paths } from 'expo-file-system'
import { planPhotos, writePair, type PhotoPlan } from '../web/src/media/pairs.ts'
import type { Selection } from './session'

class SelectedFile {
  readonly file: File
  readonly name: string
  readonly size: number
  constructor(uri: string, name?: string | null) {
    this.file = new File(uri)
    this.name = name || this.file.name
    this.size = this.file.size
  }
  // File.slice on iOS reads the entire original for each slice. Use bounded
  // reads, including for videos whose metadata is at the end of the file.
  slice(start: number, end: number) {
    return {
      arrayBuffer: async () => {
        const handle = this.file.open(FileMode.ReadOnly)
        try {
          handle.offset = start
          const count = Math.max(0, Math.min(end, this.size) - start)
          if (!count) return new ArrayBuffer(0)
          const bytes = await handle.readBytes(count)
          if (bytes.length !== count) throw Error('Incomplete file')
          return bytes.buffer.byteLength === count ? bytes.buffer : bytes.slice().buffer
        } finally {
          handle.close()
        }
      },
    }
  }
}

function source() {
  return new Promise<number>((resolve) =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: ['照片图库', '拍照或录像', '选取文件', '取消'],
        cancelButtonIndex: 3,
      },
      resolve,
    ),
  )
}

async function pickFiles(selected: SelectedFile[], live: Map<SelectedFile, SelectedFile>) {
  const mode = await source()
  if (mode === 3) return
  if (mode === 2) {
    const docs = await Documents.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })
    if (!docs.canceled) for (const doc of docs.assets) selected.push(new SelectedFile(doc.uri, doc.name))
    return
  }
  if (mode === 1 && !(await ImagePicker.requestCameraPermissionsAsync()).granted)
    throw Error('Camera permission')
  const result =
    mode === 1
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images', 'videos'], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images', 'livePhotos', 'videos'],
          allowsMultipleSelection: true,
          allowsEditing: false,
          quality: 1,
          preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
          videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
          shouldDownloadFromNetwork: true,
        })
  if (result.canceled) return
  for (const asset of result.assets) {
    const file = new SelectedFile(asset.uri, asset.fileName)
    selected.push(file)
    if (asset.type !== 'livePhoto') continue
    const video = asset.pairedVideoAsset
    if (!video) throw Error('Live Photo missing original')
    live.set(file, new SelectedFile(video.uri, video.fileName))
  }
}

function discard(file: File) {
  try {
    // Only the pickers' cache copies and the temporary package are ours.
    if (file.uri.startsWith(Paths.cache.uri.replace(/\/?$/, '/')) && file.exists) file.delete()
  } catch {
    /* iOS can evict cache files at any time. */
  }
}

function job({ file, movie, name }: PhotoPlan<SelectedFile>): Selection['items'][number] {
  return {
    name,
    async upload(url, signal, update) {
      let temp: File | undefined
      try {
        if (movie) {
          const zip = new File(
            Paths.cache,
            'privatefiles-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.livp',
          )
          zip.create()
          temp = zip
          const handle = zip.open(FileMode.WriteOnly)
          try {
            await writePair(file, movie, (chunk) => handle.writeBytesSync(chunk), signal)
          } catch (e) {
            if (signal.aborted) throw e
            return { status: 400, size: 0, error: '无法读取完整实况，请检查照片和视频原件。' }
          } finally {
            handle.close()
          }
        }
        if (signal.aborted) throw Error('cancelled')
        const body = temp || file.file
        const size = body.size
        const response = await body.upload(url, {
          httpMethod: 'POST',
          headers: { 'X-PrivateFiles': '1', 'Content-Type': 'application/octet-stream' },
          sessionType: 'foreground',
          signal,
          onProgress: (progress) => {
            if (progress.totalBytes > 0) update(progress.bytesSent / progress.totalBytes)
          },
        })
        const data = JSON.parse(response.body)
        return {
          status: response.status,
          size,
          changed: data.changed,
          identity: data.identity,
          error: data.error,
          code: data.code,
        }
      } finally {
        if (temp) discard(temp)
      }
    },
  }
}

export async function choose(signal: AbortSignal): Promise<Selection> {
  const selected: SelectedFile[] = []
  const live = new Map<SelectedFile, SelectedFile>()
  const close = () => {
    for (const asset of [...selected, ...live.values()]) discard(asset.file)
  }
  try {
    await pickFiles(selected, live)
    const items = await planPhotos(selected, signal, live)
    return { items: items.map(job), close }
  } catch (e) {
    close()
    throw e
  }
}
