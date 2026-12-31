import { btn, press, rendering } from './test-rendering.mjs'
// Build the embedded UI first. Click to first visible frame and final image, in ms.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from '@playwright/test'
const fixture = spawn('go', ['test', '-timeout=22m', '-v', '-count=1', '-run', '^TestBrowserFixture$', '.'], {
  cwd: resolve('../service'),
  env: { ...process.env, PF_BROWSER_TEST: '1', PF_GALLERY: '1', PF_MEDIA_BENCH: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const stopped = once(fixture, 'exit')
let desktop, phone, control
try {
  for await (const line of createInterface({ input: fixture.stdout })) {
    if (line.startsWith('PF_PHONE=')) phone = line.slice(9)
    if (line.startsWith('PF_CONTROL=')) {
      control = new URL(line.slice(11))
      break
    }
  }
  if (control?.hostname !== '127.0.0.1' || new URL(phone).hostname !== '127.0.0.1')
    throw Error('missing local fixture')
  desktop = await chromium.launch({ executablePath: process.env.PW_CHROMIUM })
  const local = await desktop.newPage({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    colorScheme: 'dark',
  })
  await rendering(local)
  local.setDefaultTimeout(60000)
  local.on('pageerror', (e) => console.error(e.message.slice(0, 120)))
  await local.addInitScript(() => {
    document.addEventListener(
      'click',
      (e) => {
        if (!e.target.closest('.file-row')) return
        window.start = performance.now()
        window.times = {}
        const observe = () => {
          if (performance.now() - window.start > 60000) return
          const sheet = document.querySelector('dialog[open].preview-sheet')
          const img = sheet?.querySelector('.viewer img:not(.thumbnail img)')
          if (sheet) window.times.dialog ??= Math.round(performance.now() - window.start)
          if (sheet?.querySelector('.preview-underlay.ready'))
            window.times.first ??= Math.round(performance.now() - window.start)
          if (img?.naturalWidth && img.complete && getComputedStyle(img).opacity !== '0') {
            window.times.first ??= Math.round(performance.now() - window.start)
            window.times.full = Math.round(performance.now() - window.start)
            window.times.width = img.naturalWidth
            const attempt = window.times
            void img.decode().then(() =>
              requestAnimationFrame(() => {
                if (attempt === window.times) attempt.decoded = Math.round(performance.now() - window.start)
              }),
            )
            window.times.bytes = performance
              .getEntriesByType('resource')
              .filter(
                (e) =>
                  e.name.includes('/file?') && !e.name.includes('thumb=1') && e.startTime >= window.start,
              )
              .at(-1)?.encodedBodySize
            return
          }
          requestAnimationFrame(observe)
        }
        requestAnimationFrame(observe)
      },
      true,
    )
  })
  async function measure(scope, name) {
    const item = btn(local, name).first()
    await item.dblclick()
    await local.waitForFunction(() => window.times?.decoded)
    console.log(scope, name, JSON.stringify(await local.evaluate(() => window.times)))
    // A cold large image may finish after the idle timeout.
    await local.locator('.picture-stage').hover()
    await press(local, '关闭')
  }
  await local.goto(control.href)
  await press(local, '最近使用')
  await measure('desktop/busy', 'Photo-01.jpg')
  await measure('desktop/large', 'Large-01.jpg')
  await measure('desktop/repeat', 'Large-01.jpg')
  await measure('desktop/warm', 'Photo-01.jpg')
  await btn(local, 'Photo-01.jpg')
    .first()
    .evaluate(
      (el) =>
        new Promise((resolve, reject) => {
          const image = el.closest('.file-row')?.querySelector('img[data-thumb]')
          if (!image) return reject(Error('Missing thumbnail'))
          if (image.naturalWidth) return resolve()
          image.addEventListener('load', () => resolve(), { once: true })
          setTimeout(() => reject(Error('Thumbnail timeout')), 30000)
        }),
    )
  await measure('desktop/thumbnail-ready', 'Photo-01.jpg')
  await btn(local, 'Photo-01.jpg').first().dblclick()
  await local.waitForFunction(() => window.times?.decoded)
  const width = await local
    .locator('.picture-full.ready')
    .first()
    .evaluate((img) => img.naturalWidth)
  if (width === 2048) {
    await local.locator('.picture-stage').hover()
    await local.mouse.wheel(0, -140)
    await local.waitForFunction(() => document.querySelector('.detail-layer.ready')?.naturalWidth === 3000)
    console.log('desktop/zoom: full-resolution layer active')
  }
  await local.locator('.picture-stage').hover({ position: { x: 74, y: 88 } })
  await press(local, '关闭')
  await local.goto(phone + '#/recent')
  const cdp = await local.context().newCDPSession(local)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 12,
    downloadThroughput: (50 * 1000 * 1000) / 8,
    uploadThroughput: (50 * 1000 * 1000) / 8,
  })
  await measure('network/normal', 'Photo-01.jpg')
  await measure('network/large', 'Large-01.jpg')
  await measure('network/repeat', 'Large-01.jpg')
  await btn(local, 'Large-02.jpg').first().scrollIntoViewIfNeeded()
  await btn(local, 'Large-02.jpg')
    .first()
    .evaluate(
      (el) =>
        new Promise((resolve, reject) => {
          const image = el.closest('.file-row')?.querySelector('img[data-thumb]')
          if (!image) return reject(Error('Missing thumbnail'))
          if (image.naturalWidth) return resolve()
          image.addEventListener('error', () => reject(Error('Broken thumbnail')), { once: true })
          image.addEventListener('load', () => resolve(), { once: true })
          setTimeout(() => reject(Error('Thumbnail timeout')), 30000)
        }),
    )
  await measure('network/thumbnail-ready', 'Large-02.jpg')
} finally {
  await Promise.allSettled([desktop?.close()])
  if (control?.hostname === '127.0.0.1') {
    try {
      await fetch(new URL('/api/manage/exit', control), {
        method: 'POST',
        headers: {
          'X-PrivateFiles': '1',
          'X-PrivateFiles-Control': new URLSearchParams(control.hash.slice(1)).get('control'),
        },
        signal: AbortSignal.timeout(5000),
      })
    } catch {
      fixture.kill()
    }
  } else fixture.kill()
  const [code] = await stopped
  if (code !== 0) process.exitCode = 1
}
