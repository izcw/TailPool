import { phoneAgent, phoneEvent, type PhoneCommand, type PhoneEvent } from '../media/bridge.ts'
import { ApiError } from './api'

interface PhoneWindow extends Window {
  ReactNativeWebView?: { postMessage: (value: string) => void }
}

export function phonePickerAvailable() {
  return navigator.userAgent.includes(phoneAgent) && !!(window as PhoneWindow).ReactNativeWebView?.postMessage
}

// The native side streams to the same upload endpoint as the browser. Neither
// an iOS file path nor the selected photo bytes have to cross the JS bridge.
export async function pickOnPhone(dest: { id: string; path: string }, signal: AbortSignal) {
  const bridge = (window as PhoneWindow).ReactNativeWebView!
  const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  const send = (command: PhoneCommand) => bridge.postMessage(JSON.stringify(command))
  let closed = false
  function close() {
    if (closed) return
    closed = true
    send({ id, type: 'close' })
    window.removeEventListener('pagehide', close)
  }
  window.addEventListener('pagehide', close, { once: true })
  function step<T>(command: PhoneCommand, receive: (event: PhoneEvent) => T | undefined) {
    return new Promise<T>((resolve, reject) => {
      const timeout = () => finish(() => reject(new ApiError(408, '读取照片超时，请重新选择。')))
      let timer = window.setTimeout(timeout, 600000)
      function finish(action: () => void) {
        clearTimeout(timer)
        window.removeEventListener(phoneEvent, onMessage)
        signal.removeEventListener('abort', abort)
        window.removeEventListener('pagehide', abort)
        action()
      }
      const abort = () => finish(() => reject(new Error('cancelled')))
      function onMessage(e: Event) {
        const detail = (e as CustomEvent<PhoneEvent>).detail
        if (!detail || detail.id !== id) return
        try {
          if (detail.type === 'error') throw new ApiError(422, detail.error)
          const result = receive(detail)
          if (result !== undefined) finish(() => resolve(result))
          else {
            clearTimeout(timer)
            timer = window.setTimeout(timeout, 120000)
          }
        } catch (e) {
          finish(() => reject(e))
        }
      }
      if (signal.aborted || closed) return abort()
      window.addEventListener(phoneEvent, onMessage)
      window.addEventListener('pagehide', abort, { once: true })
      signal.addEventListener('abort', abort, { once: true })
      try {
        send(command)
      } catch (error) {
        finish(() => reject(error))
      }
    })
  }
  try {
    const names = await step({ id, type: 'pick', share: dest.id, path: dest.path }, (e) =>
      e.type === 'selection' ? e.names : undefined,
    )
    return {
      close,
      items: names.map((name, index) => ({
        name,
        send: (update: (value: number) => void) =>
          step({ id, type: 'upload', index }, (e) => {
            if (e.type === 'progress' && e.index === index) update(e.fraction)
            if (e.type !== 'result' || e.index !== index) return
            if (e.status !== 201) throw new ApiError(e.status, e.error || '上传失败', e.code)
            return { size: e.size, changed: e.changed || 0, identity: e.identity }
          }),
      })),
    }
  } catch (error) {
    close()
    throw error
  }
}
