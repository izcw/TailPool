// Only the app can read file URLs. The web UI passes a relative destination
// once, then advances through the user's selection by index.
export const phoneAgent = 'PrivateFilesPhone/1'
export const phoneEvent = 'privatefiles-picker-v1'
export type PhoneCommand = { id: string } & (
  { type: 'pick'; share: string; path: string } | { type: 'upload'; index: number } | { type: 'close' }
)
export type PhoneEvent = { id: string } & (
  | { type: 'selection'; names: string[] }
  | { type: 'progress'; index: number; fraction: number }
  | {
      type: 'result'
      index: number
      size: number
      status: number
      changed?: number
      identity?: string
      error?: string
      code?: string
    }
  | { type: 'error'; error: string }
)
