// One observer per scrollport, even for a folder with thousands of files.
// Enqueue only near the viewport and remove skipped tiles from the queue.
type VisibilityGroup = {
  observer: IntersectionObserver
  callbacks: Map<Element, (visible: boolean) => void>
}
export function visibilityWatcher(rootMargin: string) {
  const observers = new Map<Element | null, VisibilityGroup>()
  return function watch(target: Element, visible: (value: boolean) => void, root: Element | null = null) {
    if (!window.IntersectionObserver) {
      visible(true)
      return
    }
    let group = observers.get(root)
    if (!group) {
      const callbacks = new Map<Element, (visible: boolean) => void>()
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) callbacks.get(entry.target)?.(entry.isIntersecting)
        },
        { root, rootMargin },
      )
      group = { observer, callbacks }
      observers.set(root, group)
    }
    const { observer, callbacks } = group
    callbacks.set(target, visible)
    observer.observe(target)
    return () => {
      if (callbacks.get(target) !== visible) return
      observer.unobserve(target)
      callbacks.delete(target)
      if (!callbacks.size) {
        observer.disconnect()
        observers.delete(root)
      }
    }
  }
}
