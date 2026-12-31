import { expect } from '@playwright/test'
import { btn, press } from './test-rendering.mjs'
import { withLibrary } from './test-library.mjs'

await withLibrary(async ({ desk, page }) => {
  const context = async (name, action) => {
    await btn(desk, name).click({ button: 'right' })
    await desk.getByRole('menuitem', { name: action, exact: true }).click()
  }
  const shareTile = btn(desk, '工作资料')
  await shareTile.hover()
  await expect(shareTile).not.toHaveAttribute('title')
  await expect(shareTile.locator('[title], [data-full-name]')).toHaveCount(0)
  await shareTile.locator('.item-title .truncate').evaluate((el) => {
    el.style.maxWidth = '8px'
  })
  await desk.mouse.move(1, 1)
  await shareTile.hover()
  await expect(shareTile.locator('.item-title')).toHaveAttribute('data-full-name', '工作资料')
  await expect(shareTile).not.toHaveAttribute('title')
  await shareTile.locator('.item-title .truncate').evaluate((el) => el.style.removeProperty('max-width'))
  await desk.mouse.move(1, 1)
  await shareTile.hover()
  await expect(shareTile.locator('[data-full-name]')).toHaveCount(0)
  await context('工作资料', '共享设置')
  const sheet = desk.locator('.sharing-sheet')
  await expect(sheet).toBeVisible()
  await expect(btn(sheet, '输入路径')).toHaveCount(0)
  if (process.env.TP_SHARE_SCREEN)
    await sheet.screenshot({ path: process.env.TP_SHARE_SCREEN, animations: 'disabled' })
  await press(sheet, '关闭')
  const meter = desk.locator('.resource-tile.compute .resource-gauge[aria-valuenow]')
  await expect(meter).toBeVisible()
  await press(desk, '工作资料')
  await expect(btn(desk, '会议纪要.txt')).toBeVisible()
  const hold = async (match) => {
    const started = Promise.withResolvers(),
      release = Promise.withResolvers()
    await desk.route(
      match,
      async (route) => {
        started.resolve()
        await release.promise
        await route.continue()
      },
      { times: 1 },
    )
    return { started: started.promise, resume: release.resolve }
  }
  const stats = await hold('**/resources?history=1')
  const response = desk.waitForResponse('**/resources?history=1')
  await press(desk, '返回')
  await stats.started
  try {
    await expect(meter).toBeVisible()
  } finally {
    stats.resume()
  }
  expect((await (await response).json()).history.length).toBeGreaterThan(1)
  const gate = await hold((url) => url.pathname.endsWith('/list') && !url.searchParams.has('peek'))
  await press(desk, '工作资料')
  await gate.started
  try {
    await expect(btn(desk, '会议纪要.txt')).toBeVisible()
  } finally {
    gate.resume()
  }
  console.log('PASS History and directory are visible while refresh is blocked')
  await press(desk, '网格视图')
  await btn(desk, '会议纪要.txt').click()
  await desk.keyboard.press('F2')
  const inline = desk.locator('.file-row:has(.inline-name)')
  const nameField = inline.locator('input')
  await expect(nameField).toBeFocused()
  expect(await nameField.evaluate((el) => [el.selectionStart, el.selectionEnd])).toEqual([0, 4])
  if (process.env.TP_GRID_SCREEN)
    await inline.screenshot({ path: process.env.TP_GRID_SCREEN, animations: 'disabled' })
  await nameField.fill('项目报告.pdf')
  await nameField.press('Enter')
  await expect(desk.getByRole('alertdialog')).toContainText('更改文件扩展名')
  await press(desk, '确认更改')
  await expect(inline.getByRole('alert')).toBeVisible()
  await nameField.press('Escape')
  await expect(btn(desk, '会议纪要.txt')).toBeVisible()
  await expect(btn(desk, '项目报告.pdf')).toBeVisible()
  await context('会议纪要.txt', '重命名')
  await nameField.fill('会议纪要.md')
  await nameField.press('Enter')
  await press(desk, '取消')
  await expect(nameField).toHaveValue('会议纪要.txt')
  await nameField.fill('会议纪要.md')
  await btn(desk, '项目').click()
  await press(desk, '确认更改')
  await expect(btn(desk, '会议纪要.md')).toBeVisible()
  await context('会议纪要.md', '重命名')
  await nameField.fill('会议纪要.txt')
  await nameField.press('Enter')
  await press(desk, '确认更改')
  await expect(btn(desk, '会议纪要.txt')).toBeVisible()
  await context('项目', '重命名')
  const field = desk.locator('.inline-name input')
  await expect(field).toBeFocused()
  await field.fill('目录名')
  await field.press('Tab')
  await expect(btn(desk, '目录名')).toBeVisible()
  await context('目录名', '删除')
  await press(desk, '删除')
  await expect(btn(desk, '目录名')).toHaveCount(0)
  await press(desk, '返回')
  await press(desk, '照片')
  await context('湖畔清晨.jpg', '删除')
  await press(desk, '删除')
  await expect(btn(desk, '湖畔清晨.jpg')).toHaveCount(0)
  await page.locator('.device-cards .device-hit').filter({ hasText: 'Windows-PC' }).tap()
  await press(page, '更多')
  await expect(page.getByRole('menuitem', { name: '回收站', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: '回收站', exact: true }).tap()
  const trash = page.locator('.trash-page')
  await expect(page.getByRole('tab', { name: '回收站' })).toHaveAttribute('aria-selected', 'true')
  await expect(btn(page, '关闭')).toHaveCount(0)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.mobile-tabs')).toBeVisible()
  await expect(btn(trash, '目录名')).toBeVisible()
  await expect(trash).toContainText('Windows-PC')
  await expect(trash).toContainText('/照片/湖畔清晨.jpg')
  await expect(page.locator('.mobile-title h1')).toHaveText('回收站')
  const deleted = btn(trash, '已删除')
  await expect(deleted).toHaveCSS('color', 'rgb(255, 255, 255)')
  await press(trash, '历史版本')
  await expect(btn(trash, '历史版本')).toHaveAttribute('aria-pressed', 'true')
  await press(trash, '已删除')
  const fieldSearch = trash.getByRole('searchbox')
  await fieldSearch.fill('Windows-PC')
  await expect(btn(trash, '目录名')).toBeVisible()
  await fieldSearch.fill('/照片/')
  await expect(btn(trash, '目录名')).toHaveCount(0)
  await expect(btn(trash, '湖畔清晨.jpg')).toBeVisible()
  await fieldSearch.fill('湖畔')
  await expect(btn(trash, '目录名')).toHaveCount(0)
  await fieldSearch.fill('')
  const image = btn(trash, '湖畔清晨.jpg')
  await expect.poll(() => image.locator('img').evaluate((el) => el.naturalWidth)).toBeGreaterThan(0)
  if (process.env.TP_MOBILE_TRASH)
    await page.screenshot({ path: process.env.TP_MOBILE_TRASH, animations: 'disabled' })
  await image.tap()
  await expect(page.locator('dialog .picture-full.ready')).toBeVisible()
  await press(page.locator('dialog.media-overlay, dialog.file-view'), '关闭')
  await expect(trash).toBeVisible()
  await btn(trash, '目录名').tap()
  await expect(trash).toContainText('文件夹为空')
  await trash.locator('.tp-up').tap()
  await btn(trash, '恢复 · 湖畔清晨.jpg').tap()
  await press(trash, '恢复')
  await expect(trash.getByRole('status')).toHaveText('已恢复')
  await expect(btn(desk, '湖畔清晨.jpg')).toBeVisible({ timeout: 16500 })
  await page.getByRole('tab', { name: '设备', exact: true }).tap()
  await press(page, '工作资料')
  const note = btn(page, '会议纪要.txt')
  await note.waitFor()
  const box = await note.boundingBox()
  const point = {
    pointerType: 'touch',
    isPrimary: true,
    pointerId: 23,
    bubbles: true,
    cancelable: true,
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
  }
  await note.dispatchEvent('pointerdown', point)
  await page.locator('.floating').waitFor()
  await note.dispatchEvent('pointerup', point)
  await page.getByRole('menuitem', { name: '重命名', exact: true }).tap()
  const mobile = page.locator('.inline-name input')
  await expect(mobile).toBeFocused()
  await mobile.fill('新名称.txt')
  await btn(page, '项目报告.pdf').tap()
  await expect(btn(page, '新名称.txt')).toBeVisible()
  await page.getByRole('tab', { name: '回收站', exact: true }).tap()
  await expect(trash).toBeVisible()
  await page.getByRole('tab', { name: '设备', exact: true }).tap()
  await expect(btn(page, '新名称.txt')).toBeVisible()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  if (process.env.TP_TABS) await page.screenshot({ path: process.env.TP_TABS, animations: 'disabled' })
  console.log(
    'PASS Desktop inline folder rename, mobile multi-share trash, photo preview, folder listing and restore',
  )
  // A synthetic wide JPEG with padding crosses the 2 MiB viewing threshold.
  const jpeg = await desk.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 2600
    c.height = 1500
    c.getContext('2d').fillRect(0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg').split(',')[1]
  })
  const file = 'camera.jpg'
  await press(desk, '新建')
  const picker = desk.waitForEvent('filechooser')
  await desk.getByRole('menuitem', { name: '上传文件', exact: true }).click()
  await (
    await picker
  ).setFiles({
    name: file,
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([Buffer.from(jpeg, 'base64'), Buffer.alloc(3 << 20)]),
  })
  const thumbnail = btn(desk, file).locator('img').first()
  await expect(thumbnail).toBeVisible({ timeout: 15000 })
  await expect.poll(() => thumbnail.evaluate((el) => el.naturalWidth)).toBeGreaterThan(0)
  await press(page, '返回')
  await press(page, '照片')
  const requests = []
  page.on('request', (req) => {
    const { pathname, searchParams } = new URL(req.url())
    if (pathname.endsWith('/file') && searchParams.get('path') === file && !searchParams.has('thumb')) {
      requests.push(searchParams.has('preview') ? 'preview' : searchParams.has('fit') ? 'fit' : 'original')
    }
  })
  for (let i = 0; i < 2; i++) {
    await press(page, file)
    const stage = page.locator('dialog .picture-stage')
    const view = stage.locator('.picture-full.ready').first()
    await expect(view).toBeVisible()
    expect(await view.evaluate((img) => img.naturalWidth)).toBe(2048)
    const bounds = await stage.boundingBox()
    await stage.dispatchEvent('wheel', {
      deltaY: -200,
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2,
    })
    const original = stage.locator('.detail-layer.ready')
    await expect(original).toBeVisible()
    expect(await original.evaluate((img) => img.naturalWidth)).toBe(2600)
    // The wheel gesture starts the viewer's two-second auto-hide timer.
    // Slow decoders may finish after it fires. Restore the controls by touch.
    if (await page.locator('dialog.media-overlay.controls-hidden').count()) await stage.tap()
    await press(page.locator('dialog.media-overlay, dialog.file-view'), '关闭')
    await expect(stage).toHaveCount(0)
  }
  expect(requests).toEqual(['fit', 'original'])
  console.log('PASS WebKit JPEG 2048 → 2600 on zoom, one request per layer across two opens')
  // A fresh document has no cached folder previews.
  await press(desk, '返回')
  await expect(shareTile).toBeVisible()
  const script = await hold('**/assets/index-*.js')
  const peek = await hold((url) => url.pathname.endsWith('/list') && url.searchParams.get('peek') === '1')
  await desk.reload({ waitUntil: 'commit' })
  try {
    await expect(desk.locator('.tp-launch')).toBeVisible()
  } finally {
    script.resume()
  }
  try {
    await expect(desk.locator('.files.shares [data-reading]').first()).toBeVisible()
  } finally {
    peek.resume()
  }
  await expect(desk.locator('.files.shares [data-reading]')).toHaveCount(0)
  await expect(shareTile).toBeVisible()
  console.log('PASS cold start and slow folder indicators')
})
