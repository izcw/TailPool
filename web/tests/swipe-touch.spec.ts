import { expect, test } from '@playwright/test'
import { rendering } from '../scripts/test-rendering.mjs'

test.use({ viewport: { width: 402, height: 756 }, hasTouch: true, isMobile: true })
test('a continuous touch swipe stays on its original file across other rows and can reverse', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'Protocol touch input is available in Chromium, retargeting is tested separately in WebKit.',
  )
  await rendering(page)
  await page.goto('/#/files/pc-work')
  const rows = page.locator('.files.list .file-row')
  await expect(rows.first()).toBeVisible()
  const row = rows.nth(1)
  const face = row.locator('.slide-contents')
  const origin = (await face.boundingBox())!
  const y = origin.y + origin.height / 2
  const touch = await page.context().newCDPSession(page)
  const put = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, at = y) => {
    await touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y: at, id: 7 }],
    })
  }
  const left = async () => Math.round(origin.x - (await face.boundingBox())!.x)
  await put('touchStart', 290)
  await put('touchMove', 267)
  await put('touchMove', 220, y + 5)
  await expect.poll(left).toBeGreaterThan(50)
  await put('touchMove', 175, y + 58)
  await put('touchMove', 117, y + 107)
  await expect.poll(left).toBeGreaterThan(145)
  await expect(face).toHaveClass(/dragging/)
  await expect(page.locator('.file-row.swiped')).toHaveCount(1)
  await put('touchMove', 251, y + 102)
  await expect.poll(left).toBeLessThan(50)
  await put('touchEnd')
  await expect.poll(left).toBe(0)
  await expect(page.locator('.file-row.swiped,dialog[open],.floating')).toHaveCount(0)
  await put('touchStart', 290)
  await put('touchMove', 255)
  await put('touchMove', 192, y + 8)
  await put('touchMove', 115, y + 115)
  await put('touchEnd')
  await expect(row.locator('.swipe-actions')).toBeVisible()
  await expect(page.locator('.file-row.swiped')).toHaveCount(1)
  await expect(face).not.toHaveClass(/dragging/)
  await expect(page.locator('dialog[open],.floating')).toHaveCount(0)
  await touch.detach()
})
