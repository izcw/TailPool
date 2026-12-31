import test from 'node:test'
import assert from 'node:assert/strict'
import { visibilityWatcher } from '../src/visibility.ts'

test('folder probes share one viewport observer and release stale callbacks', (t) => {
  const groups: Observer[] = []
  class Observer {
    targets = new Set<Element>()
    disconnected = false
    notify: (events: { target: Element; isIntersecting: boolean }[]) => void
    constructor(callback: Observer['notify']) {
      this.notify = callback
      groups.push(this)
    }
    observe(target: Element) {
      this.targets.add(target)
    }
    unobserve(target: Element) {
      this.targets.delete(target)
    }
    disconnect() {
      this.disconnected = true
    }
  }
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const oldObserver = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver')
  t.after(() => {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (oldObserver) Object.defineProperty(globalThis, 'IntersectionObserver', oldObserver)
    else Reflect.deleteProperty(globalThis, 'IntersectionObserver')
  })
  Object.assign(globalThis, { window: globalThis, IntersectionObserver: Observer })
  const watch = visibilityWatcher('0px')
  const seen: number[] = []
  const nodes = Array.from({ length: 200 }, () => ({}) as Element)
  const remove = nodes.map((node, i) => watch(node, (visible) => visible && seen.push(i)))
  assert.equal(groups.length, 1)
  const [observer] = groups
  assert.equal(observer.targets.size, nodes.length)
  remove[0]!()
  observer.notify(nodes.slice(0, 3).map((target) => ({ target, isIntersecting: true })))
  assert.deepEqual(seen, [1, 2])
  assert.equal(observer.disconnected, false)
  for (const stop of remove) stop!()
  assert.equal(observer.targets.size, 0)
  assert.equal(observer.disconnected, true)
  watch(nodes[0], () => {})!()
  assert.equal(groups.length, 2)
})
