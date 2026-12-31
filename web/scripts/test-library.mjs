import { btn, rendering } from './test-rendering.mjs'
// Render the production UI against real files in a temporary test library.
// These devices only exist in the Go test process; no example directory,
// network identity or testing flag is included in a distribution build.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve, join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { chromium, webkit, expect } from '@playwright/test'
export async function withLibrary(check) {
  const folder = resolve(process.env.PF_GALLERY_OUT || '../service/release/gallery')
  mkdirSync(folder, { recursive: true })
  const fixture = spawn(
    'go',
    ['test', '-timeout=22m', '-v', '-count=1', '-run', '^TestBrowserFixture$', '.'],
    {
      cwd: resolve('../service'),
      env: { ...process.env, PF_BROWSER_TEST: '1', PF_GALLERY: '1' },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const stopped = once(fixture, 'exit')
  async function shot(p, name) {
    if (process.env.TP_NO_SHOTS === '1') return
    await p.evaluate(() => document.fonts.ready)
    await p.waitForTimeout(280)
    await p.screenshot({
      path: join(folder, name + '.png'),
      animations: name === 'video-details' ? 'allow' : 'disabled',
    })
    console.log('Captured', name)
  }
  let desktop, ios, phone, control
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
    ios = await webkit.launch({ executablePath: process.env.PW_WEBKIT })
    const options = {
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      reducedMotion: 'reduce',
      colorScheme: 'light',
    }
    const errors = []
    const desk = await desktop.newPage({ ...options, viewport: { width: 1440, height: 900 } })
    await rendering(desk)
    const mobile = { ...options, isMobile: true, hasTouch: true, viewport: { width: 402, height: 874 } }
    const page = await ios.newPage(mobile)
    await rendering(page)
    for (const p of [desk, page]) {
      p.setDefaultTimeout(40000)
      p.on('pageerror', (e) => errors.push(e.message.slice(0, 300)))
      p.on('response', (r) => {
        if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname)
      })
    }
    await Promise.all([desk.goto(control.href), page.goto(phone)])
    await desk.locator('.content .device-cards .device-wallpaper').first().waitFor()
    await expect(desk.locator('.content .device-cards .device-hit')).toHaveCount(4)
    await shot(desk, 'desktop-home')
    await desk.locator('.content .device-cards .device-hit').first().click()
    await btn(desk, '工作资料').waitFor()
    await desk.waitForFunction(() =>
      document.querySelector('.resource-tile.compute .resource-gauge')?.hasAttribute('aria-valuenow'),
    )
    await desk.mouse.move(0, 0)
    await expect(desk.locator('.recent')).toHaveCount(0)
    await page.getByText('Home NAS').waitFor()
    await desk.locator('.side-devices .device-wallpaper').first().waitFor()
    await page.locator('.device-cards .device-wallpaper').first().waitFor()
    await check({ desk, page, phone, control, shot, ios, desktop, mobile, options })
    expect(errors).toEqual([])
  } finally {
    await Promise.allSettled([desktop?.close(), ios?.close()])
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
}
