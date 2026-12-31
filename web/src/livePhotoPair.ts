import { writePair } from './media/pairs.ts'
export { box, maxCover, maxClip, maxSeconds, coverExtension, inspectClip, planPhotos } from './media/pairs.ts'

export async function pairPhoto(photo: Blob, movie: File, name: string, signal: AbortSignal) {
  const parts: BlobPart[] = []
  await writePair(photo, movie, (chunk) => parts.push(new Blob([chunk as Uint8Array<ArrayBuffer>])), signal)
  return new File(parts, name, { type: 'application/octet-stream' })
}
