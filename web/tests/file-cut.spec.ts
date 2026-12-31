import { expect, test, type Locator, type Page } from '@playwright/test'
import { btn, press, rendering } from '../scripts/test-rendering.mjs'

const action = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
const row = (page: Page, key: string) => page.locator('[data-row="pc-' + key + '"]')

async function fileMenu(file: Locator, mobile: boolean) {
  const button = file.locator('.open-item')
  if (!mobile) return button.click({ button: 'right' })
  await button.scrollIntoViewIfNeeded()
  const b = (await button.boundingBox())!
  const touch = {
    pointerType: 'touch',
    isPrimary: true,
    pointerId: 9,
    bubbles: true,
    cancelable: true,
    clientX: b.x + b.width / 2,
    clientY: b.y + b.height / 2,
  }
  await button.dispatchEvent('pointerdown', touch)
  await expect(file.page().locator('.floating')).toBeVisible()
  await button.dispatchEvent('pointerup', touch)
}

test('Cut keeps the original gray until cancel or paste in a different folder', async ({
  page,
  isMobile,
}) => {
  await rendering(page)
  await page.goto('/#/files/pc-work')
  const source = row(page, 'notes')
  const card = source.locator('.slide-contents')
  const create = async () => press(page, isMobile ? '更多' : '新建')
  const cut = async () => {
    await fileMenu(source, isMobile)
    await action(page, '剪切').click()
    await expect(card).toHaveCSS('filter', 'grayscale(1)')
    await expect(card).toHaveCSS('opacity', '0.48')
    await expect(source.locator('.item-title')).toHaveText('会议纪要.txt')
  }
  await cut()
  await create()
  await expect(action(page, '粘贴')).toHaveCount(0)
  await action(page, '取消剪切').click()
  await expect(card).toHaveCSS('opacity', '1')
  await cut()
  await press(page, '网格视图')
  await expect(card).toHaveCSS('filter', 'grayscale(1)')
  await press(page, '项目')
  await create()
  await action(page, '粘贴').click()
  await expect(source).toBeVisible()
  await expect(card).toHaveCSS('opacity', '1')
  await create()
  await expect(action(page, '粘贴')).toHaveCount(0)
  await expect(action(page, '取消剪切')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await press(page, '返回')
  await expect(row(page, 'projects')).toBeVisible()
  await expect(source).toHaveCount(0)
  await page.reload()
  await press(page, '项目')
  await expect(source).toBeVisible()
  await page.goto('/#/files/pc-movies')
  await fileMenu(row(page, 'waves'), isMobile)
  await expect(action(page, '复制')).toBeVisible()
  await expect(action(page, '剪切')).toHaveCount(0)
})

test('Cut expires without touching the source and shortcuts cancel or replace the selection', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile)
  await rendering(page)
  await page.clock.install()
  await page.goto('/#/files/pc-work')
  const source = row(page, 'notes')
  const other = row(page, 'budget')
  const originals = page.locator('.is-cut')
  const cut = async () => {
    await source.locator('.open-item').click()
    await page.keyboard.press('Control+x')
    await expect(originals).toHaveCount(1)
  }
  await cut()
  await page.keyboard.press('Escape')
  await expect(originals).toHaveCount(0)
  await cut()
  await other.locator('.open-item').click()
  await page.keyboard.press('Control+c')
  await expect(originals).toHaveCount(0)
  await cut()
  await page.clock.fastForward(121_000)
  await expect(originals).toHaveCount(0)
  await expect(source).toBeVisible()
  await press(page, '新建')
  await expect(action(page, '粘贴')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await source.locator('.open-item').click()
  await other.locator('.open-item').click({ modifiers: ['Control'] })
  await page.keyboard.press('Control+x')
  await expect(originals).toHaveCount(2)
  await press(page, '项目')
  await page.keyboard.press('Control+v')
  await expect(source).toBeVisible()
  await expect(other).toBeVisible()
  await expect(originals).toHaveCount(0)
  await page.keyboard.press('Control+v')
  await expect(page.locator('.files .file-row')).toHaveCount(3)
})

test('Cut does not move a folder into itself or a read-only folder', async ({ page, isMobile }) => {
  await rendering(page)
  await page.goto('/#/files/pc-work')
  await fileMenu(row(page, 'projects'), isMobile)
  await action(page, '剪切').click()
  await expect(row(page, 'projects')).toHaveClass(/is-cut/)
  await press(page, '项目')
  await press(page, isMobile ? '更多' : '新建')
  await expect(action(page, '粘贴')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto('/#/files/pc-movies')
  await expect(btn(page, '流动光影.mp4')).toBeVisible()
  if (isMobile) {
    await press(page, '更多')
    await expect(action(page, '粘贴')).toHaveCount(0)
    await page.keyboard.press('Escape')
  } else await page.keyboard.press('Control+v')
  await expect(row(page, 'projects')).toHaveCount(0)
  await page.goto('/#/files/pc-work')
  const folder = row(page, 'projects')
  await expect(folder).toHaveClass(/is-cut/)
  await fileMenu(folder, isMobile)
  await action(page, '取消剪切').click()
  await expect(folder).not.toHaveClass(/is-cut/)
})
