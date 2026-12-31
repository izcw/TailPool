import { test, expect, type Locator } from '@playwright/test'
import { btn, rendering } from '../scripts/test-rendering.mjs'

const center = async (row: Locator) => {
  const r = (await row.boundingBox())!
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
const order = (list: Locator) =>
  list.locator(':scope > .device-item').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-row')))

test('Device reordering moves the original card, shifts neighbours and persists across views', async ({
  page,
  isMobile,
}) => {
  await rendering(page)
  await page.goto('/')
  const cards = page.locator('.content .device-cards')
  const side = page.locator('.side-devices')
  const group = isMobile ? cards : side
  const hits = group.locator('.device-hit')
  await expect(hits).toHaveCount(4)
  await expect.poll(() => order(group)).toEqual(['pc', 'mac', 'linux', 'nas'])
  const first = hits.first()
  const a = await center(first)
  const b = await center(hits.nth(2))
  const event = {
    isPrimary: true,
    pointerId: 6,
    pointerType: 'touch',
    clientX: a.x,
    clientY: a.y,
    bubbles: true,
  }
  if (isMobile) {
    await first.dispatchEvent('pointerdown', event)
    await expect(group.locator('[data-lifted]')).toHaveCount(1)
    await first.dispatchEvent('pointermove', { ...event, clientX: b.x, clientY: b.y })
  } else {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 7 })
  }
  await expect(group.locator('[data-lifted]')).toHaveAttribute('data-row', 'pc')
  expect(await group.locator(':scope > *').count()).toBe(4)
  await expect(group.locator('[draggable=true]')).toHaveCount(0)
  await expect(group.locator('[data-lifted] .device-hit')).toHaveCSS('outline-style', 'none')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect.poll(async () => Math.abs((await center(first)).y - b.y)).toBeLessThan(2)
  await expect.poll(async () => Math.abs((await center(hits.nth(1))).y - a.y)).toBeLessThan(2)
  await expect.poll(async () => Math.abs((await center(hits.nth(1))).x - a.x)).toBeLessThan(2)
  if (isMobile) await first.dispatchEvent('pointerup', { ...event, clientX: b.x, clientY: b.y })
  else await page.mouse.up()
  const changed = ['mac', 'linux', 'pc', 'nas']
  await expect.poll(() => order(group)).toEqual(changed)
  await expect.poll(() => order(cards)).toEqual(changed)
  await expect(page.locator('[data-reordering],[data-lifted],.popover')).toHaveCount(0)
  await page.reload()
  await expect.poll(() => order(cards)).toEqual(changed)
  if (isMobile) {
    await btn(page, '列表视图').tap()
    const lines = page.locator('.device-lines')
    await expect.poll(() => order(lines)).toEqual(changed)
    const row = lines.locator('.device-hit').first()
    const { x, y } = await center(row)
    await row.dispatchEvent('pointerdown', { ...event, clientX: x, clientY: y })
    await expect(lines.locator('[data-lifted]')).toHaveCount(1)
    await row.dispatchEvent('pointermove', { ...event, clientX: x, clientY: y + 170 })
    await row.dispatchEvent('pointercancel', event)
    await expect.poll(() => order(lines)).toEqual(changed)
    await row.dispatchEvent('pointerdown', { ...event, clientX: x, clientY: y })
    await expect(lines.locator('[data-lifted]')).toHaveCount(1)
    await row.dispatchEvent('pointerup', { ...event, clientX: x, clientY: y })
    const menu = page.getByRole('menu')
    await expect(menu).toHaveAttribute('aria-orientation', 'vertical')
    await expect(menu.locator('button > span').first()).toHaveText('设备信息')
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await row.tap()
    await expect(page).toHaveURL(/#\/files\/mac$/)
  } else {
    const card = cards.locator('.device-hit').first()
    const start = await center(card)
    const destination = await center(cards.locator('.device-hit').nth(1))
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(destination.x, destination.y, { steps: 5 })
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await order(cards)).toEqual(changed)
    await card.press('Alt+ArrowRight')
    await expect.poll(() => order(side)).toEqual(['linux', 'mac', 'pc', 'nas'])
    await expect(cards.locator('[data-row=mac] .device-hit')).toBeFocused()
    await side.locator('[data-row=pc] .device-hit').click()
    await expect(page).toHaveURL(/#\/files\/pc$/)
  }
})
