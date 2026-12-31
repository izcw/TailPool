import { useEffect, useEffectEvent } from 'react'

// Keep the browser's Save Page shortcut outside the active text editor.
// The unload guard is attached only while the file has unsaved changes.
export function useEditorKeys(active: boolean, dirty: boolean, save: (() => void) | undefined) {
  const saveNow = useEffectEvent(() => save?.())
  useEffect(() => {
    if (!active) return
    function shortcut(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing || e.key.toLowerCase() !== 's')
        return
      if (!(e.target instanceof Element) || !e.target.closest('dialog[open].preview-sheet')) return
      e.preventDefault()
      if (!e.repeat) saveNow()
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [active])
  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
}
