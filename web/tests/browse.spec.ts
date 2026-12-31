import { test, expect } from '@playwright/test'
import type { Page, Locator } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { rendering } from '../scripts/test-rendering.mjs'

test.beforeEach(async ({ page }) => {
  await rendering(page)
})

const btn = (p: Page, name: string) =>
  p
    .getByRole('button', { name, exact: true })
    .or(p.getByRole('tab', { name, exact: true }))
    .or(p.getByRole('radio', { name, exact: true }))
const action = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true })
const at = (p: Page, id: string) => p.locator('[data-row="' + id + '"]').first()
const device = (p: Page, id: string) => at(p, id).locator('.device-hit')
async function openItem(item: Locator) {
  if (await item.evaluate((el) => !!el.closest('.wide'))) await item.dblclick()
  else await item.click()
}
const open = (p: Page, id: string) => openItem(at(p, id).locator('.open-item'))
async function hold(p: Page, id: string) {
  const row = at(p, id).locator('.slide-contents')
  await row.dispatchEvent('pointerdown', {
    pointerType: 'touch',
    isPrimary: true,
    clientX: 175,
    clientY: 310,
  })
  await expect(p.locator('.popover.floating')).toBeVisible()
  await row.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true })
}
async function swipe(p: Page, id: string) {
  const row = at(p, id).locator('.slide-contents')
  for (const [type, clientX] of [
    ['pointerdown', 285],
    ['pointermove', 212],
    ['pointermove', 145],
    ['pointerup', 145],
  ] as const) {
    await row.dispatchEvent(type, { pointerType: 'touch', isPrimary: true, clientX, clientY: 270 })
  }
}
test('Browse devices, open an image, switch layouts and search nested files', async ({ page, isMobile }) => {
  await page.goto('/')
  await expect(device(page, 'pc')).toBeVisible()
  if (isMobile) {
    await btn(page, '搜索').tap()
    await page.locator('input[type=search]').fill('100.92')
    await expect(device(page, 'pc')).toHaveCount(0)
    await btn(page, '清除').click()
    await device(page, 'pc').tap()
  } else {
    await expect(page.locator('.side-nav button.active')).toHaveText('首页')
    await page.locator('.content .device-hit').first().click()
  }
  await expect(at(page, 'pc-photos')).toBeVisible()
  await btn(page, isMobile ? '网格视图' : '列表视图').click()
  await expect(page.locator(isMobile ? '.files.grid' : '.shares.list')).toBeVisible()
  await open(page, 'pc-photos')
  const thumbnail = at(page, 'pc-lake').locator('.thumbnail')
  await expect(thumbnail).toHaveCSS('box-shadow', 'none')
  await expect(thumbnail).toHaveCSS('border-radius', '0px')
  await expect(at(page, 'pc-lake').locator('.meta')).toHaveCSS('font-size', '10px')
  await open(page, 'pc-lake')
  await expect
    .poll(() => page.locator('dialog img').evaluate((v: HTMLImageElement) => v.naturalWidth))
    .toBeGreaterThan(600)
  if (!isMobile) await page.locator('.picture-stage').hover()
  await btn(page, '关闭').click()
  await btn(page, '返回').click()
  await btn(page, '搜索').click()
  await page.locator('input[type=search]').fill('会议')
  await expect(at(page, 'pc-notes')).toBeVisible()
  await expect(at(page, 'pc-lake')).toHaveCount(0)
})

test('Edit, reload, and download text, then verify read-only actions', async ({ page }) => {
  await page.goto('/#/files/pc-work')
  await open(page, 'pc-notes')
  await btn(page, '编辑').click()
  await page.locator('textarea').fill('纪要 · 新版本')
  await btn(page, '保存').click()
  await page.reload()
  await open(page, 'pc-notes')
  await expect(page.locator('pre')).toHaveText('纪要 · 新版本')
  const file = page.waitForEvent('download', { timeout: 7000 })
  await btn(page, '下载').click()
  expect((await readFile(await (await file).path())).toString()).toEqual('纪要 · 新版本')
  await btn(page, '关闭').click()
  await page.goto('/#/files/pc-apps')
  await open(page, 'pc-appdoc')
  await expect(btn(page, '编辑')).toHaveCount(0)
  await expect(btn(page, '删除')).toHaveCount(0)
  await btn(page, '关闭').click()
  await btn(page, '更多').click()
  await expect(action(page, '新建文件夹')).toHaveCount(0)
})

test('Discovery, offline device, new folder, upload and transfer records', async ({ page, isMobile }) => {
  await page.goto('/')
  await device(page, 'nas').click()
  await expect(page.locator('.content .device-notice h2')).toHaveText('设备离线')
  await expect(page.locator('.device-illustration .device-art')).toHaveCSS('filter', /grayscale/)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.file-row,.monitor-layout')).toHaveCount(0)
  await btn(page, '重新连接').click()
  await btn(page, '返回').click()
  await btn(page, '添加设备').first().click()
  await page.getByRole('button', { name: /Mac mini/ }).click()
  await expect(device(page, 'mini')).toBeVisible()
  await device(page, 'mini').click()
  await open(page, 'mini-work')
  if (!isMobile) {
    await expect(btn(page, '上传文件')).toHaveCount(0)
    await btn(page, '更多').click()
    await expect(action(page, '上传文件')).toHaveCount(0)
    await expect(action(page, '新建文件')).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  await btn(page, isMobile ? '更多' : '新建').click()
  await expect(action(page, '上传文件')).toHaveCount(1)
  await expect(action(page, '新建文件')).toHaveCount(1)
  await action(page, '新建文件夹').click()
  await page.locator('dialog input').fill('夏季摄影')
  await btn(page, '保存').click()
  await expect(btn(page, '夏季摄影').locator('.folder-art')).toHaveAttribute('data-files', '0')
  await expect(btn(page, '夏季摄影').locator('.folder-leaf')).toHaveCount(0)
  await openItem(btn(page, '夏季摄影'))
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '导入文件.txt', mimeType: 'text/plain', buffer: Buffer.from('sample') })
  await openItem(btn(page, '导入文件.txt'))
  await expect(page.locator('pre')).toHaveText('sample')
  await btn(page, '关闭').click()
  await btn(page, '传输记录').click()
  await expect(page.locator('.transfer')).toContainText('导入文件.txt')
  await btn(page, '定位 · 导入文件.txt').click()
  await expect(page.locator('.is-located')).toContainText('导入文件.txt')
  if (!isMobile) {
    await btn(page, '导入文件.txt').click({ button: 'right' })
    await action(page, '删除').click()
    await btn(page, '删除').click()
    await btn(page, '传输记录').click()
    await expect(btn(page, '已删除 · 导入文件.txt')).toBeDisabled()
  }
})

test('Desktop copies a folder, downloads a zip, and moves a file between devices', async ({
  page,
  isMobile,
}) => {
  test.skip(!!isMobile)
  await page.goto('/#/files/pc-work')
  await at(page, 'pc-projects').click({ button: 'right' })
  await action(page, '拷贝到').click()
  await page.locator('.chooser').filter({ hasText: 'MacBook Pro' }).click()
  await page.locator('.chooser').filter({ hasText: '下载' }).click()
  await btn(page, '拷贝到这里').click()
  await page.goto('/#/files/mac-downloads')
  await btn(page, '项目').click({ button: 'right' })
  const download = page.waitForEvent('download')
  await action(page, '下载').click()
  const archive = unzipSync(await readFile(await (await download).path()))
  expect(Object.keys(archive)).toEqual(['项目/项目计划.txt'])
  await page.goto('/#/files/pc-work')
  await at(page, 'pc-notes').click({ button: 'right' })
  await action(page, '移动到').click()
  await page.locator('.chooser').filter({ hasText: 'Linux Server' }).click()
  await page.locator('.chooser').filter({ hasText: '技术文档' }).click()
  await btn(page, '移动到这里').click()
  await expect(at(page, 'pc-notes')).toHaveCount(0)
  await page.goto('/#/files/linux-docs')
  await expect(at(page, 'pc-notes')).toBeVisible()
})
test('Long press, swipe, cancel and confirm on mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile)
  await page.goto('/#/files/pc-work')
  await hold(page, 'pc-notes')
  await action(page, '收藏').click()
  await btn(page, '我的收藏').tap()
  await expect(at(page, 'pc-notes')).toBeVisible()
  await swipe(page, 'pc-notes')
  await at(page, 'pc-notes').locator('.swipe-action.delete').tap()
  await btn(page, '取消').tap()
  await expect(at(page, 'pc-notes')).toBeVisible()
  await swipe(page, 'pc-notes')
  await at(page, 'pc-notes').locator('.swipe-action.delete').tap()
  await page.locator('dialog').getByRole('button', { name: '删除', exact: true }).tap()
  await expect(at(page, 'pc-notes')).toHaveCount(0)
  await page.goto('/#/files/pc')
  await swipe(page, 'pc-apps')
  await expect(at(page, 'pc-apps').locator('.swipe-action.delete')).toHaveCount(0)
})

test('Select multiple rows, toggle dark mode, persist the English preference', async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/#/files/pc-work')
  await btn(page, '更多').click()
  if (process.env.PF_TEST_NO_GL === '1')
    await expect(action(page, '选择')).toHaveCSS('color', 'rgb(243, 244, 248)')
  if (isMobile)
    await expect(page.getByRole('menuitem')).toHaveText([
      '选择',
      '上传文件',
      '新建文件',
      '新建文件夹',
      '排序方式',
    ])
  await action(page, '选择').click()
  await btn(page, '全选').click()
  await expect(page.locator('.picked')).toHaveCount(4)
  await btn(page, '完成').click()
  await btn(page, '设置').click()
  await btn(page, '深色').click()
  await page.getByRole('combobox').first().click()
  await page.getByRole('option', { name: 'English' }).click()
  await page.reload()
  await expect(btn(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})

test('PDF previews render without a plug-in, zoom, and never preload on the home screen', async ({
  page,
}) => {
  const requested: string[] = []
  page.on('request', (event) => requested.push(new URL(event.url()).pathname))
  await page.goto('/#/files/pc-work')
  expect(requested.some((p) => p.includes('pdf.worker'))).toBe(false)
  await open(page, 'pc-report')
  const canvas = page.locator('.pdf-page canvas')
  await expect(canvas).toBeVisible({ timeout: 10000 })
  expect(
    await canvas.evaluate((c: HTMLCanvasElement) => {
      const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
      for (let i = 0; i < data.length; i += 4) if (data[i] < 90 && data[i + 2] > 195) return true
      return false
    }),
  ).toBe(true)
  await btn(page, '放大').click()
  await expect(canvas).toHaveClass('zoomed')
  await btn(page, '适应页面').click()
  await btn(page, '关闭').click()
  await expect(page.locator('dialog')).toHaveCount(0)
})

test('Edits require explicit discard and a manual refresh reads the latest local copy', async ({
  page,
  context,
}) => {
  await page.goto('/#/files/pc-work')
  await open(page, 'pc-notes')
  await btn(page, '编辑').click()
  await page.locator('textarea').fill('初稿')
  await btn(page, '关闭').click()
  await page.keyboard.press('Escape')
  await expect(btn(page, '放弃更改')).toBeVisible()
  await btn(page, '继续编辑').click()
  await expect(page.locator('textarea')).toHaveValue('初稿')
  await btn(page, '关闭').click()
  await btn(page, '放弃更改').click()
  const other = await context.newPage()
  await rendering(other)
  await other.goto('/#/files/pc-work')
  await open(other, 'pc-notes')
  await btn(other, '编辑').click()
  await other.locator('textarea').fill('另一标签页的改动')
  await btn(other, '保存').click()
  await expect(other.getByRole('status')).toContainText('已保存')
  await btn(page, '刷新').click()
  await expect(btn(page, '刷新')).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('status')).toContainText('已刷新')
  await open(page, 'pc-notes')
  await expect(page.locator('pre')).toHaveText('另一标签页的改动')
  await other.close()
})
test('Selecting a recent file keeps it visible in the desktop selection', async ({ page, isMobile }) => {
  test.skip(!!isMobile)
  await page.goto('/#/files/pc')
  await expect(at(page, 'pc-work')).toBeVisible()
  await expect(at(page, 'pc-report')).toHaveCount(0)
  await expect(page.getByText('最近文件', { exact: true })).toHaveCount(0)
  await btn(page, '最近使用').click()
  await at(page, 'pc-report')
    .locator('button.open-item')
    .click({ modifiers: ['Control'] })
  await expect(page).toHaveURL(/#\/recent$/)
  await expect(at(page, 'pc-report')).toHaveClass(/picked/)
  await btn(page, '完成').click()
  await expect(page.locator('.picked')).toHaveCount(0)
})
test('Landscape phones preserve device navigation and touch actions', async ({ page, isMobile }) => {
  test.skip(!isMobile)
  await page.goto('/')
  await page.setViewportSize({ width: 874, height: 402 })
  await expect(page.locator('.mobile-tabs')).toBeVisible()
  await device(page, 'pc').tap()
  await expect(page.locator('.files.list')).toBeVisible()
  await swipe(page, 'pc-work')
  await expect(at(page, 'pc-work').locator('.swipe-action.delete')).toBeVisible()
  await page.setViewportSize({ width: 402, height: 874 })
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 402)
})

test('Quick Look fits photos, resets zoom on navigation and opens compact file properties', async ({
  page,
}) => {
  await page.goto('/#/files/pc-photos')
  await open(page, 'pc-lake')
  await expect(page.locator('.picture-full.ready')).toBeVisible()
  const dialog = page.getByRole('dialog')
  if (await page.locator('.wide').count()) await dialog.locator('.picture-stage').hover()
  await btn(page, '文件信息').click()
  await expect(dialog.locator('.file-inspector')).toContainText('1800 × 1200')
  await btn(page, '文件信息').click()
  if (await page.locator('.wide').count()) await dialog.locator('.picture-stage').hover()
  await btn(page, '放大').click()
  await expect(dialog.locator('.look-percent')).toHaveText('150%')
  await btn(page, '向右旋转').click()
  await expect(dialog.locator('.quarter')).toHaveCount(1)
  if (await page.locator('.narrow').count()) {
    await expect(dialog.locator('.media-step')).toHaveCount(0)
    await btn(page, '适应窗口').tap()
    const stage = dialog.locator('.picture-stage')
    const touch = (type: string, clientX: number) =>
      stage.dispatchEvent(type, {
        clientX,
        clientY: 340,
        pointerId: 7,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
      })
    await touch('pointerdown', 310)
    await touch('pointermove', 110)
    await touch('pointerup', 110)
  } else await btn(page, '下一个').click()
  await expect(dialog.locator('.look-percent')).toHaveText('100%')
  await expect(dialog.locator('.quarter')).toHaveCount(0)
  await expect(dialog.locator('.picture-full.ready')).toBeVisible()
  await btn(page, '关闭').click()
  await page.goto('/#/files/pc-work')
  await open(page, 'pc-budget')
  await expect(dialog.locator('.read-sheet')).toContainText('场地')
  await expect(dialog.locator('.read-sheet')).toContainText('2400')
  if (await page.locator('.wide').count()) await dialog.locator('.viewer').hover()
  await btn(page, '文件信息').click()
  await expect(dialog.locator('.file-inspector')).toContainText('XLSX')
  await expect(dialog.locator('.no-preview')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '下载', exact: true })).toBeEnabled()
})

test('New file stays above the mobile keyboard as its viewport pans and rotates', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile)
  await page.goto('/#/files/pc-work')
  await btn(page, '更多').tap()
  await action(page, '新建文件').tap()
  const dialog = page.getByRole('dialog')
  const field = dialog.getByRole('textbox')
  await expect(field).toBeFocused()
  for (const [height, offsetTop] of [
    [430, 0],
    [373, 98],
    [196, 56],
    [448, 10],
  ]) {
    await page.evaluate(
      ([height, offsetTop]) => {
        const viewport = window.visualViewport!
        Object.defineProperties(viewport, {
          height: { configurable: true, value: height },
          offsetTop: { configurable: true, value: offsetTop },
        })
        viewport.dispatchEvent(new Event('resize'))
        viewport.dispatchEvent(new Event('scroll'))
      },
      [height, offsetTop],
    )
    for (const el of [field, btn(page, '保存')]) {
      const rect = (await el.boundingBox())!
      expect(rect.y).toBeGreaterThanOrEqual(offsetTop)
      expect(rect.y + rect.height).toBeLessThanOrEqual(offsetTop + height)
    }
    await expect(field).toBeFocused()
  }
  await field.fill('移动记录.md')
  await btn(page, '保存').tap()
  await expect(page.locator('dialog.editing')).toBeVisible()
})

test('A listed photo stays visible until the preview has decoded', async ({ page }) => {
  await page.goto('/#/files/pc-photos')
  const tile = at(page, 'pc-lake').locator('.thumbnail img')
  await tile.evaluate((img: HTMLImageElement) => img.decode())
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = async function () {
      if (this.matches('.picture-full')) {
        this.dataset.decoding = 'pending'
        await new Promise<void>((resolve) =>
          this.addEventListener('resume-decode', () => resolve(), { once: true }),
        )
      }
      return decode.call(this)
    }
  })
  await open(page, 'pc-lake')
  const stage = page.locator('.picture-stage')
  const preview = stage.locator('.picture-full')
  await expect(preview).toHaveAttribute('data-decoding', 'pending')
  await expect(stage).toHaveAttribute('aria-busy', 'true')
  const underlay = stage.locator('canvas.preview-underlay.ready')
  await expect(underlay).toBeVisible()
  const pixels = await underlay.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas
    return {
      side: Math.max(width, height),
      alpha: canvas.getContext('2d')!.getImageData(width / 2, height / 2, 1, 1).data[3],
    }
  })
  expect(pixels.side).toBeLessThanOrEqual(512)
  expect(pixels.alpha).toBe(255)
  await preview.dispatchEvent('resume-decode')
  await expect(stage).toHaveAttribute('aria-busy', 'false')
  await expect(preview).toHaveCSS('opacity', '1')
  await expect(underlay).toHaveCount(0)
})
