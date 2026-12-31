import test from 'node:test'
import assert from 'node:assert/strict'
import { fitPhoto, maxZoom, placePhoto, wheelFactor, zoomAt } from '../src/photoTransform.ts'

const photo = { width: 900, height: 600, ratio: 1.5 }
const anchor = { x: 220, y: -70 }

test('wheel and pinch keep the same point under the pointer or moving midpoint', () => {
  const first = zoomAt(photo, fitPhoto, 2, anchor)
  assert.deepEqual(first, { zoom: 2, x: -220, y: 70 })
  const second = zoomAt(photo, first, 3, anchor, { x: 240, y: -60 })
  assert.deepEqual(second, { zoom: 3, x: -420, y: 150 })
  assert.deepEqual(zoomAt(photo, second, 0.5, anchor), fitPhoto)
  assert.equal(zoomAt(photo, first, 20, anchor).zoom, maxZoom)
})

test('pan bounds respect letterboxing and rotation', () => {
  const tall = { width: 900, height: 600, ratio: 2 / 3 }
  assert.deepEqual(placePhoto(tall, 2, 90, -700), { zoom: 2, x: 0, y: -300 })
  assert.deepEqual(placePhoto(tall, 3, -800, 700), { zoom: 3, x: -150, y: 600 })
  assert.deepEqual(placePhoto({ ...photo, ratio: 3 }, 2, 500, 250), { zoom: 2, x: 450, y: 0 })
})

test('wheel normalizes pixels, lines, pages and capped high-frequency input', () => {
  assert.equal(wheelFactor(-100, 0, 800), 1.2)
  assert.equal(wheelFactor(3, 1, 800), wheelFactor(96, 0, 800))
  assert.equal(wheelFactor(-1, 2, 800), wheelFactor(-240, 0, 800))
  assert.ok(Math.abs(wheelFactor(-1, 0, 800) ** 100 - 1.2) < 1e-12)
  assert.ok(Math.abs(wheelFactor(-80, 0, 800) * wheelFactor(80, 0, 800) - 1) < 1e-12)
})
