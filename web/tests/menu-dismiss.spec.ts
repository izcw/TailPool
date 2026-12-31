import { test, expect, type Locator } from '@playwright/test'
import { btn, press, rendering } from '../scripts/test-rendering.mjs'

for (const grid of [false, true]) {
  test(
    'Dismiss file menu without activating a file, folder or toolbar in ' + (grid ? 'grid' : 'list'),
    async ({ page, isMobile }) => {
      await rendering(page)
      await page.goto('/#/files/pc-work')
      const file = btn(page, '会议纪要.txt')
      const folder = btn(page, '项目')
      const report = btn(page, '项目报告.pdf')
      const menu = page.locator('.popover')
      const initial = page.url()
      await expect(file).toBeVisible()
      if (grid) await press(page, '网格视图')
      async function open() {
        if (isMobile) {
          const b = (await file.boundingBox())!
          const init = {
            isPrimary: true,
            pointerId: 4,
            pointerType: 'touch',
            bubbles: true,
            clientX: b.x + b.width * 0.94,
            clientY: b.y + b.height * 0.5,
          }
          await file.dispatchEvent('pointerdown', init)
          await expect(menu).toBeVisible()
          await file.dispatchEvent('pointerup', init)
          await file.dispatchEvent('click', { detail: 1 })
        } else await file.click({ button: 'right' })
        await expect(menu).toBeVisible()
      }
      const dismiss = async (el?: Locator) => {
        const point = el
          ? await el.evaluate((el) => {
              const r = el.getBoundingClientRect()
              for (const x of [0.12, 0.8, 0.5])
                for (const y of [0.5, 0.8, 0.2]) {
                  const px = r.x + r.width * x,
                    py = r.y + r.height * y
                  if (el.contains(document.elementFromPoint(px, py))) return [px, py]
                }
              throw Error('No exposed point on ' + el.outerHTML.slice(0, 140))
            })
          : [9, 9]
        if (isMobile) await page.touchscreen.tap(point[0], point[1])
        else await page.mouse.click(point[0], point[1])
        await expect(menu).toHaveCount(0)
        await expect(page.locator('dialog[open], [role=menu], [role=searchbox]')).toHaveCount(0)
        await expect(page).toHaveURL(initial)
      }
      for (const item of [undefined, folder, report, btn(page, '搜索'), btn(page, '我的收藏')]) {
        await open()
        await dismiss(item)
      }
      await open()
      await page.getByRole('menuitem', { name: '预览', exact: true }).click()
      await expect(page.locator('dialog[open]')).toBeVisible()
      await press(page, '关闭')
      await open()
      await dismiss(folder)
      await press(page, '项目')
      await expect(btn(page, '项目计划.txt')).toBeVisible()
    },
  )
}

test('Dismiss top toolbar menu without opening another file', async ({ page, isMobile }) => {
  await rendering(page)
  await page.goto('/#/files/pc-work')
  await press(page, '更多')
  await expect(page.getByRole('menu').first()).toBeVisible()
  const file = btn(page, '会议纪要.txt')
  const r = (await file.boundingBox())!
  if (isMobile) await page.touchscreen.tap(r.x + 30, r.y + r.height * 0.5)
  else await page.mouse.click(r.x + 30, r.y + r.height * 0.5)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await press(page, '会议纪要.txt')
  await expect(page.locator('dialog[open]')).toBeVisible()
})
