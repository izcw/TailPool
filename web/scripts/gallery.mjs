// Production UI against a throwaway local library, in Chromium and touch WebKit.
import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { btn, press } from './test-rendering.mjs'
import { withLibrary } from './test-library.mjs'

await withLibrary(async ({ desk, page, shot }) => {
  async function mobileFrame() {
    const dialog = page.locator('dialog.mobile-viewer')
    await expect
      .poll(() => dialog.boundingBox(), { timeout: 10000 })
      .toEqual({ x: 0, y: 0, ...page.viewportSize() })
    await expect(dialog).toHaveCSS('border-radius', '0px')
    await expect(btn(page, '放大窗口')).toHaveCount(0)
  }
  await shot(desk, 'desktop')
  await desk.setViewportSize({ width: 1280, height: 720 })
  await shot(desk, 'desktop-compact')
  await press(desk, '工作资料')
  await btn(desk, '项目报告.pdf').waitFor()
  await desk.mouse.move(1, 1)
  await shot(desk, 'desktop-files')
  await press(desk, '搜索')
  await desk.getByRole('searchbox').fill('项目')
  await expect(btn(desk, '会议纪要.txt')).toHaveCount(0)
  await shot(desk, 'desktop-search')
  await desk.getByRole('searchbox').press('Escape')
  await press(desk, '返回')
  await desk.setViewportSize({ width: 1440, height: 900 })
  await press(desk, '下载')
  await btn(desk, '设计素材.zip').waitFor()
  await press(desk, '设计素材.zip')
  await desk.locator('.read-archive').waitFor()
  await shot(desk, 'archive-list')
  await desk.locator('dialog .viewer').hover()
  await press(desk, '文件信息')
  await desk.locator('.file-inspector').getByText('文件数').waitFor()
  await shot(desk, 'archive-info')
  await press(desk, '关闭')
  await press(desk, '返回')
  await press(desk, '折叠侧栏')
  await shot(desk, 'rail')
  await press(desk, '展开侧栏')
  await desk.locator('.side-devices .device-hit').nth(1).click({ button: 'right' })
  await desk.getByRole('menuitem', { name: '重命名' }).click()
  await desk.getByLabel('显示名称').fill('工作室 Mac')
  await shot(desk, 'name')
  await press(desk, '关闭')
  await shot(page, 'mobile')
  await btn(page, '搜索').tap()
  await page.getByRole('searchbox').fill('Mac')
  await shot(page, 'mobile-search')
  await press(page, '清除')
  await page.getByRole('searchbox').press('Escape')
  await press(page, '添加设备')
  await btn(page, '添加到主页 · Mac Studio').waitFor()
  await shot(page, 'add')
  await press(page, '关闭')
  await press(page, '列表视图')
  await page.reload()
  await page.locator('.device-lines').getByText('Home NAS').waitFor()
  await shot(page, 'mobile-list')
  await press(page, '卡片视图')
  await page.locator('.device-cards').waitFor()
  await page.getByText('Windows-PC').click()
  await btn(page, '工作资料').waitFor()
  await shot(page, 'folders')
  await press(page, '工作资料')
  await btn(page, '项目报告.pdf').waitFor()
  await btn(page, '项目报告.pdf').click()
  await mobileFrame()
  await press(page, '文件信息')
  await page.locator('.file-inspector').getByText('页数').waitFor()
  await press(page, '文件信息')
  await press(page, '收藏')
  await press(page, '关闭')
  await btn(page, '项目报告.pdf').blur()
  await shot(page, 'files')
  await press(page, '项目预算.xlsx')
  await page.locator('.read-sheet').waitFor()
  await shot(page, 'phone-spreadsheet')
  await press(page, '文件信息')
  await page.locator('.file-inspector').getByText('工作表').waitFor()
  await mobileFrame()
  await shot(page, 'phone-spreadsheet-info')
  await press(page, '关闭')
  await press(page, '会议纪要.txt')
  await mobileFrame()
  await press(page, '文件信息')
  await page.locator('.file-inspector').getByText('UTF-8').waitFor()
  await page.locator('.file-inspector').getByText('行数').waitFor()
  await press(page, '关闭')
  const row = btn(page, '会议纪要.txt')
  const point = await row.boundingBox()
  const touch = {
    pointerType: 'touch',
    isPrimary: true,
    pointerId: 1,
    clientX: 155,
    clientY: point.y + 20,
    bubbles: true,
  }
  await row.dispatchEvent('pointerdown', touch)
  await page.locator('.floating').waitFor()
  await row.dispatchEvent('pointerup', touch)
  await shot(page, 'hold')
  await page.keyboard.press('Escape')
  await row.blur()
  await row.dispatchEvent('pointerdown', { ...touch, clientX: 330 })
  await row.dispatchEvent('pointermove', { ...touch, clientX: 116 })
  await page.waitForTimeout(80)
  await row.dispatchEvent('pointerup', { ...touch, clientX: 116 })
  await page.locator('.swipe-actions').waitFor()
  await shot(page, 'swipe')
  await page.locator('.swipe-actions').getByRole('button', { name: '收藏', exact: true }).click()
  await press(page, '返回')
  await press(page, '照片')
  await expect(page.locator('.thumbnail img')).toHaveCount(5)
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.thumbnail img')].every((i) => i.naturalWidth > 0),
  )
  await shot(page, 'photos')
  await press(page, '湖畔清晨.jpg')
  await page.locator('.picture-full.ready').waitFor()
  await shot(page, 'phone-preview')
  const landscape = await page.locator('.picture-stage').boundingBox()
  expect(landscape).toEqual({ x: 0, y: 0, ...page.viewportSize() })
  const stage = page.locator('.picture-stage')
  await stage.tap()
  await expect(page.locator('.viewer-tools')).toHaveCSS('opacity', '0')
  await shot(page, 'phone-clean')
  await stage.tap()
  await expect(page.locator('.viewer-tools')).toHaveCSS('opacity', '1')
  const finger = (pointerId, clientX) => ({
    pointerType: 'touch',
    pointerId,
    clientX,
    clientY: 420,
    isPrimary: pointerId === 1,
    button: 0,
  })
  await stage.dispatchEvent('pointerdown', finger(1, 150))
  await stage.dispatchEvent('pointerdown', finger(2, 250))
  await stage.dispatchEvent('pointermove', finger(2, 335))
  await stage.dispatchEvent('pointerup', finger(2, 335))
  await stage.dispatchEvent('pointerup', finger(1, 150))
  await expect(page.locator('.look-percent')).toHaveText('185%')
  await press(page, '适应窗口')
  await expect(page.locator('.look-percent')).toHaveText('100%')
  const swipePicture = async (direction) => {
    const start = direction === 1 ? 286 : 88
    const end = direction === 1 ? 88 : 286
    await stage.dispatchEvent('pointerdown', finger(1, start))
    await stage.dispatchEvent('pointermove', finger(1, end))
    await stage.locator('.photo-neighbor canvas.ready').waitFor()
    await stage.dispatchEvent('pointerup', finger(1, end))
  }
  await swipePicture(1)
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', '海边日落.jpg')
  await swipePicture(-1)
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', '湖畔清晨.jpg')
  await page.locator('.picture-full.ready[alt="湖畔清晨.jpg"]').waitFor()
  await press(page, '向右旋转')
  await expect(page.locator('.picture-stage.quarter')).toBeVisible()
  expect(await page.locator('.picture-stage').boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() })
  await shot(page, 'phone-rotate')
  await expect(page.locator('.quick-look.maximized')).toHaveCount(1)
  await expect(btn(page, '放大窗口')).toHaveCount(0)
  await swipePicture(1)
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', '海边日落.jpg')
  await swipePicture(-1)
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-label', '湖畔清晨.jpg')
  await page.locator('.picture-full.ready[alt="湖畔清晨.jpg"]').waitFor()
  await press(page, '文件信息')
  await page.getByText('FE 24-70mm F2.8 GM II').waitFor()
  await shot(page, 'phone-details')
  await press(page, '关闭')
  await press(page, '网格视图')
  await shot(page, 'grid')
  await press(page, '列表视图')
  for (const name of ['海边日落.jpg', '海浪.mp4', '湖畔清晨.jpg']) {
    await press(page, name)
    await mobileFrame()
    const saved = page.waitForEvent('download')
    await press(page, '下载')
    await (await saved).delete()
    await press(page, '关闭')
  }
  await press(page, '传输记录')
  await btn(page, '定位 · 海边日落.jpg').waitFor()
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.transfer .thumbnail img').length === 3 &&
      [...document.querySelectorAll('.transfer .thumbnail img')].every((i) => i.naturalWidth > 0),
  )
  await page
    .locator('.transfer-direction')
    .first()
    .evaluate((el) => {
      if (el.offsetHeight > 25) throw new Error('Metadata wrapped')
    })
  await shot(page, 'transfers')
  await press(page, '定位 · 海边日落.jpg')
  await expect(page.getByRole('dialog')).toContainText('浏览器下载项')
  await press(page, '查看源文件位置')
  await page.locator('.is-located').waitFor()
  await shot(page, 'located')
  await press(page, '快速剪贴板')
  for (const text of [
    'https://tailscale.com/kb/',
    '周三 10:00 开项目会，记得带上新版预算表。',
    '共享资料 / 照片 / 湖畔清晨.jpg',
  ]) {
    await page.getByLabel('剪贴内容').fill(text)
    await press(page, '发送到剪贴板')
    await page.locator('.clip-stack').getByText(text, { exact: true }).waitFor()
  }
  await page.getByLabel('选择剪贴文件').setInputFiles({
    name: '湖畔清晨.jpg',
    mimeType: 'image/jpeg',
    buffer: readFileSync('public/samples/lake.jpg'),
  })
  await press(page, '发送到剪贴板')
  await page.locator('.clip-entry img').waitFor()
  // Simulate a user paste outside the editor on mobile browsers
  // where direct clipboard access is not available.
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', 'https://tailscale.com/download/')
    document.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  })
  await expect(page.locator('.clip-current')).toContainText('https://tailscale.com/download/')
  await page.getByLabel('剪贴内容').fill('周五前确认照片备份清单')
  await page.getByLabel('剪贴内容').blur()
  await page.locator('.toast').waitFor({ state: 'hidden' })
  await shot(page, 'clipboard')
  await press(page, '设置')
  await page.locator('.language-choice [role=combobox]').click()
  await page.getByRole('option', { name: '跟随系统' }).click()
  await shot(page, 'settings')
  await press(page, '深色')
  await shot(page, 'dark')
  await press(desk, '照片')
  await press(desk, '网格视图')
  await desk.waitForFunction(
    () =>
      document.querySelectorAll('.thumbnail img').length === 5 &&
      [...document.querySelectorAll('.thumbnail img')].every((i) => i.naturalWidth > 0),
  )
  await shot(desk, 'media')
  await press(desk, '新建')
  await shot(desk, 'create-menu')
  await desk.getByRole('menuitem', { name: '新建文件', exact: true }).click()
  await desk.getByLabel('名称', { exact: true }).fill('拍摄笔记.md')
  await shot(desk, 'new-file')
  await press(desk, '关闭')
  await btn(desk, '海边日落.jpg').click({ button: 'right' })
  await shot(desk, 'delete-menu')
  await desk.keyboard.press('Escape')
  await expect(desk.locator('.hover-player')).toHaveCount(0)
  await btn(desk, '海浪.mp4').hover()
  await desk.locator('.hover-player.inline.playing').waitFor()
  await desk.waitForFunction(() => document.querySelector('.hover-player')?.currentTime > 0.12)
  await shot(desk, 'hover-grid')
  await desk.mouse.move(1, 1)
  await expect(desk.locator('.hover-player')).toHaveCount(0)
  await press(desk, '列表视图')
  await btn(desk, '海浪.mp4').hover()
  await desk.locator('.hover-player.floating.playing').waitFor()
  await shot(desk, 'hover')
  await press(desk, '湖畔清晨.jpg')
  await desk.locator('.picture-full.ready').waitFor()
  await expect(desk.locator('.hover-player')).toHaveCount(0)
  await shot(desk, 'frost')
  await desk.emulateMedia({ colorScheme: 'dark' })
  await shot(desk, 'frost-dark')
  const photo = desk.locator('.picture-stage')
  const frame = await photo.boundingBox()
  await expect(desk.locator('.viewer-tools')).toHaveCSS('opacity', '0')
  await shot(desk, 'photo-clean')
  await desk.mouse.move(frame.x + frame.width * 0.71, frame.y + frame.height * 0.65)
  await expect(desk.locator('.viewer-tools')).toHaveCSS('opacity', '1')
  await desk.mouse.wheel(0, -200)
  await expect(desk.locator('.look-percent')).toHaveText('144%')
  await shot(desk, 'photo-wheel')
  await press(desk, '适应窗口')
  await press(desk, '文件信息')
  await desk.getByText('FE 24-70mm F2.8 GM II').waitFor()
  await shot(desk, 'info-dark')
  await desk.emulateMedia({ colorScheme: 'light' })
  await shot(desk, 'info')
  await press(desk, '文件信息')
  await press(desk, '放大')
  await expect(desk.locator('.look-percent')).toHaveText('150%')
  const zoomed = await desk.locator('.picture-stage').boundingBox()
  const centerX = zoomed.x + zoomed.width / 2,
    centerY = zoomed.y + zoomed.height / 2
  // The zoom label can update one presentation frame before the transform.
  const fullPhoto = desk.locator('.picture-full.ready')
  await expect
    .poll(async () => Math.abs((await fullPhoto.boundingBox()).width - 1.5 * zoomed.width))
    .toBeLessThan(1)
  const beforeDrag = await fullPhoto.boundingBox()
  await desk.mouse.move(centerX, centerY)
  await desk.mouse.down()
  await desk.mouse.move(centerX + 68, centerY + 38, { steps: 6 })
  await desk.mouse.up()
  await expect
    .poll(async () => (await desk.locator('.picture-full.ready').boundingBox()).x - beforeDrag.x)
    .toBeGreaterThan(55)
  await press(desk, '向右旋转')
  await expect(desk.locator('.picture-stage.quarter')).toHaveCount(1)
  // The toolbar owns horizontal keys while focused. Return focus to the
  // image before exercising gallery navigation with the keyboard.
  await photo.click()
  await desk.keyboard.press('ArrowRight')
  await expect(desk.getByRole('dialog')).toHaveAttribute('aria-label', '海边日落.jpg')
  await expect(desk.locator('.look-percent')).toHaveText('100%')
  await desk.keyboard.press('ArrowLeft')
  await expect(desk.getByRole('dialog')).toHaveAttribute('aria-label', '湖畔清晨.jpg')
  await desk.emulateMedia({ colorScheme: 'light' })
  await press(desk, '关闭')
  await press(desk, '海浪.mp4')
  await desk.locator('.viewer video').waitFor()
  await press(desk, '文件信息')
  await desk.locator('.file-inspector').getByText(/fps/).waitFor()
  await desk.locator('.file-inspector').getByText('视频编码').waitFor()
  await desk.locator('.viewer video').evaluate(async (video) => {
    video.muted = true
    await video.play()
  })
  await desk.waitForFunction(() => {
    const v = document.querySelector('.viewer video')
    return !v.seeking && v.readyState >= 3 && v.currentTime > 1.9
  })
  await desk.locator('.viewer video').evaluate((video) => video.pause())
  await desk.waitForTimeout(450)
  await shot(desk, 'video-details')
  await press(desk, '关闭')
  await press(desk, '网格视图')
  for (const n of ['清晨森林.jpg', '海浪.mp4', '湖畔清晨.jpg']) {
    await press(desk, n)
    const d = desk.waitForEvent('download')
    await press(desk, '下载')
    await (await d).delete()
    await press(desk, '关闭')
  }
  const files = desk.waitForEvent('filechooser')
  await press(desk, '新建')
  await desk.getByRole('menuitem', { name: '上传文件', exact: true }).click()
  await (
    await files
  ).setFiles([
    { name: '拍摄清单.txt', mimeType: 'text/plain', buffer: Buffer.from('照片备份清单') },
    { name: '拍摄安排.pdf', mimeType: 'application/pdf', buffer: readFileSync('public/samples/report.pdf') },
  ])
  await btn(desk, '拍摄清单.txt').waitFor()
  await btn(desk, '拍摄清单.txt').click({ button: 'right' })
  await desk.getByRole('menuitem', { name: '删除', exact: true }).click()
  await press(desk, '删除')
  await btn(desk, '拍摄清单.txt').waitFor({ state: 'hidden' })
  await press(desk, '传输记录')
  await expect(btn(desk, '已删除 · 拍摄清单.txt')).toBeDisabled()
  await desk.waitForFunction(
    () =>
      document.querySelectorAll('.transfer .thumbnail img').length === 3 &&
      [...document.querySelectorAll('.transfer .thumbnail img')].every((i) => i.naturalWidth > 0),
  )
  await desk.locator('.toast').waitFor({ state: 'hidden' })
  await shot(desk, 'desk-transfers')
  for (const column of ['.transfer-place', '.transfer-size']) {
    const x = await desk
      .locator(column)
      .evaluateAll((cols) => cols.map((el) => el.getBoundingClientRect().left))
    expect(new Set(x).size, column + ' aligned at ' + x.join(',')).toBe(1)
  }
  await desk.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await desk.evaluate(() => navigator.clipboard.writeText('https://tailscale.com/download/'))
  await press(desk, '快速剪贴板')
  await desk.locator('.clip-current').getByText('https://tailscale.com/download/').waitFor()
  await desk.getByText('https://tailscale.com/kb/').waitFor()
  await desk.getByLabel('剪贴内容').fill('周五前确认照片备份清单')
  await desk.getByLabel('剪贴内容').blur()
  await shot(desk, 'desk-clipboard')
  await press(desk, '设置')
  await shot(desk, 'desktop-settings')
  await press(desk, '共享设置')
  await desk.locator('.address-qr').waitFor()
  await shot(desk, 'controls')
})
