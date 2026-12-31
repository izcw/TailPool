import { expect, test, type Locator } from '@playwright/test'
import { btn, press, rendering } from '../scripts/test-rendering.mjs'

async function point(item: Locator, x = 0.5, y = 0.5) {
  const b = (await item.boundingBox())!
  return { clientX: b.x + b.width * x, clientY: b.y + b.height * y }
}

for (const grid of [false, true])
  test('Drag files from the grab point in ' + (grid ? 'grid' : 'list'), async ({ page, isMobile }) => {
    await rendering(page)
    await page.goto('/#/files/pc-work')
    await expect(btn(page, '会议纪要.txt')).toBeVisible()
    if (grid) await press(page, '网格视图')
    const source = page.locator('[data-row=pc-notes] .slide-contents')
    const target = page.locator('[data-row=pc-projects] .slide-contents')
    const active = page.locator('.moving-file')
    const menu = page.locator('.popover.floating')
    const sourceButton = source.locator('.open-item')
    await expect(source).toBeInViewport({ ratio: 0.98 })
    const start = await point(source, 0.27, 0.39)
    const end = await point(target)
    const original = await source.boundingBox()
    const touch = { pointerType: 'touch', isPrimary: true, pointerId: 5, bubbles: true, cancelable: true }
    const gesture = (event: string, at = start) => sourceButton.dispatchEvent(event, { ...touch, ...at })
    const lift = async () => {
      if (isMobile) {
        await gesture('pointerdown')
        await expect(menu).toBeVisible()
        await gesture('pointermove', { clientX: start.clientX + 8, clientY: start.clientY + 6 })
        await expect(menu).toBeVisible()
        await expect(active).toHaveCount(0)
        await gesture('pointermove', { clientX: start.clientX, clientY: start.clientY - 17 })
        await expect(menu).toHaveCount(0)
        await gesture('pointermove', end)
      } else {
        await page.mouse.move(start.clientX, start.clientY)
        await page.mouse.down()
        await page.mouse.move(end.clientX, end.clientY, { steps: 10 })
        await expect(sourceButton).toHaveCSS('cursor', 'grabbing')
      }
      await expect(active).toHaveCount(1)
      await expect(active.locator('.item-title')).toHaveText('会议纪要.txt')
      await expect(active.locator('.meta')).toBeVisible()
      await expect(page.locator('.drop-target')).toHaveAttribute('data-row', 'pc-projects')
      const grip = await point(active, 0.27, 0.39)
      expect(Math.abs(grip.clientX - end.clientX)).toBeLessThan(2)
      expect(Math.abs(grip.clientY - end.clientY)).toBeLessThan(2)
    }
    if (isMobile) {
      // Normal stationary long press leaves the menu usable.
      await gesture('pointerdown')
      await expect(menu).toBeVisible()
      await gesture('pointerup')
      // A compatibility click can land on the new menu without a new press.
      await menu.getByRole('menuitem').first().dispatchEvent('click', { detail: 1 })
      await expect(menu).toBeVisible()
      await expect(page.locator('dialog[open]')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
    }
    await lift()
    if (isMobile) await gesture('pointercancel', end)
    else {
      await page.keyboard.press('Escape')
      await page.mouse.up()
    }
    await expect(page.locator('.drop-target,.dragging-files,.moving-file')).toHaveCount(0)
    expect(await source.boundingBox()).toEqual(original)
    await lift()
    if (isMobile) await gesture('pointerup', end)
    else await page.mouse.up()
    await expect(active).toHaveCount(0)
    await expect(source).toHaveCount(0)
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await press(page, '项目')
    await expect(source).toBeVisible()
  })

test('Folder video poster and one-click refresh fit small and wide headers', async ({ page, isMobile }) => {
  await rendering(page)
  await page.goto('/#/files/pc')
  const movie = page.locator('[data-row=pc-movies] .folder-leaf')
  const poster = movie.locator('img.leaf-poster.ready')
  await expect(poster).toHaveCSS('opacity', '1', { timeout: 18000 })
  await expect(poster).toHaveCSS('filter', /blur\([1-9]/)
  await expect(movie.locator('video')).toHaveCount(0)
  await press(page, '工作资料')
  const refresh = btn(page, '刷新')
  await expect(refresh).toBeVisible()
  for (const width of isMobile ? [320, 350, 375, 390, 430] : [821, 930, 1024, 1260]) {
    await page.setViewportSize({ width, height: 810 })
    const actions = page.locator('.pf-view-tools')
    const tools = (await actions.boundingBox())!
    const title = (await page.locator(isMobile ? '.mobile-title h1' : '.desktop-head .crumbs').boundingBox())!
    expect(title.x + title.width).toBeLessThanOrEqual(tools.x + 1)
    expect(tools.x + tools.width).toBeLessThanOrEqual(width)
  }
  await refresh.click()
  await expect(refresh).toHaveAttribute('aria-busy', 'true')
  await expect(refresh).toHaveAttribute('aria-busy', 'false')
  await press(page, '更多')
  await expect(page.getByRole('menuitem', { name: '刷新' })).toHaveCount(0)
})
