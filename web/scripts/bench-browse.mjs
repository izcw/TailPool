// Run after build:service. New browser contexts have empty HTTP caches.
// The local service itself is already running, with warm static assets.
import { withLibrary } from './test-library.mjs'
import { press, rendering } from './test-rendering.mjs'

async function startup({ desktop, options, phone }) {
  const page = await desktop.newPage({ ...options, viewport: { width: 1280, height: 800 } })
  try {
    await rendering(page)
    const session = await page.context().newCDPSession(page)
    await session.send('Network.enable')
    await session.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 40,
      downloadThroughput: 1250000,
      uploadThroughput: 1250000,
    })
    await page.goto(phone, { waitUntil: 'commit' })
    await page.waitForFunction(() => document.querySelector('.content .device-cards .device-hit'))
    return await page.evaluate(() => ({
      deviceListMs: Math.round(performance.now()),
      entryBytes: performance
        .getEntriesByType('resource')
        .filter((r) => r.name.includes('/assets/index-'))
        .reduce((sum, r) => sum + r.encodedBodySize, 0),
    }))
  } finally {
    await page.close()
  }
}

// Isolate the selection update from server listing time and image decoding.
// Measure the DOM state change, not paint time or the animation's duration.
async function selection(desk) {
  const items = Array.from({ length: 200 }, (_, i) => ({
    name: '长文件名_Example_' + i + '.txt',
    changed: 1700000000000 + i,
    folder: false,
    size: 2030,
  }))
  await desk.route('**/api/library/local/list?**', (route) => {
    if (route.request().url().includes('peek=1')) return route.continue()
    return route.fulfill({ json: { items, total: items.length, start: 0, offset: items.length } })
  })
  await press(desk, '工作资料')
  await desk
    .locator('.files .file-row')
    .nth(items.length - 1)
    .waitFor({ state: 'attached' })
  await desk.waitForTimeout(600)
  return desk.evaluate(async () => {
    const rows = [...document.querySelectorAll('.files .open-item')].slice(0, 6)
    const times = []
    for (let i = 0; i < 28; i++) {
      const el = rows[i % rows.length]
      const start = performance.now()
      await new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (el.getAttribute('aria-pressed') !== 'true') return
          observer.disconnect()
          clearTimeout(timer)
          resolve()
        })
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(new Error('Selection did not update'))
        }, 3000)
        observer.observe(el, { attributes: true })
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      })
      if (i >= 4) times.push(performance.now() - start)
      await new Promise(requestAnimationFrame)
    }
    times.sort((a, b) => a - b)
    return { medianMs: (times[11] + times[12]) / 2, p95Ms: times[22] }
  })
}

await withLibrary(async (library) => {
  for (let i = 0; i < 3; i++) console.log('Startup', await startup(library))
  console.log('Selection', await selection(library.desk))
})
