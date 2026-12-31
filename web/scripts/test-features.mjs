// These checks drive the production build through local temporary shares.
// No operating-system folders, Tailscale peers or browser profiles are used.
import { expect } from '@playwright/test'
import { btn, press } from './test-rendering.mjs'
import { documents } from './test-documents.mjs'
import { withLibrary } from './test-library.mjs'

// Test the rendered content, since a WebGL canvas can be ready but blank
// after presentation or after a viewport resize.
const ink = async (p) => {
  const stage = p.locator('.viewer .model-stage')
  const frame = await stage.screenshot()
  const stats = await p.evaluate(async (src) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + src
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const bytes = ctx.getImageData(0, 0, c.width, c.height).data
    let ink = 0
    for (let i = 0; i < bytes.length; i += 4) if (Math.min(bytes[i], bytes[i + 1], bytes[i + 2]) < 165) ink++
    return { ink, pixels: bytes.length / 4 }
  }, frame.toString('base64'))
  // The coloured boat over a pale background must remain visible at rest.
  return stats.ink / stats.pixels
}

async function mobileMedia({ page, shot }) {
  const screenCheck = async (locator) => {
    await expect
      .poll(() => locator.boundingBox(), { timeout: 11000, message: 'Viewer should cover the viewport' })
      .toEqual({ x: 0, y: 0, ...page.viewportSize() })
    const overflow = await locator.evaluate((el) => [
      el.clientWidth,
      el.clientHeight,
      el.scrollWidth,
      el.scrollHeight,
      getComputedStyle(el).borderRadius,
    ])
    expect(overflow[4]).toBe('0px')
    expect(overflow[2] - overflow[0]).toBeLessThanOrEqual(1)
  }
  const checkControls = async () => {
    const tools = await page
      .locator(
        '.photo-view .viewer-tools button,.photo-view .sheet-title button,.photo-view button.media-step',
      )
      .evaluateAll((buttons) =>
        buttons.map((b) => {
          const r = b.getBoundingClientRect()
          const center = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          return [
            b.getAttribute('aria-label'),
            Math.round(r.x),
            Math.round(r.y),
            Math.round(r.width),
            Math.round(r.height),
            b.disabled || b.getAttribute('aria-disabled') === 'true' || center?.closest('button') === b,
          ]
        }),
      )
    const view = page.viewportSize()
    expect(tools.length).toBeGreaterThanOrEqual(7)
    for (const [name, x, y, w, h, ok] of tools) {
      expect(x, name).toBeGreaterThanOrEqual(0)
      expect(y, name).toBeGreaterThanOrEqual(0)
      expect(x + w, name).toBeLessThanOrEqual(view.width + 1)
      expect(y + h, name).toBeLessThanOrEqual(view.height + 1)
      expect(ok, name).toBe(true)
    }
  }
  await page.getByText('Windows-PC').first().tap()
  for (const [folder, names] of [
    ['工作资料', ['会议纪要.txt', '项目报告.pdf', '项目预算.xlsx']],
    ['照片', ['海浪.mp4', '海边日落.jpg']],
    ['下载', ['模型.glb', '设计素材.zip']],
  ]) {
    await press(page, folder)
    for (const name of names) {
      await press(page, name)
      const dialog = page.locator('dialog.mobile-viewer')
      await dialog.waitFor()
      const ext = name.split('.').at(-1)
      if (ext === 'xlsx') await expect(dialog.locator('.read-sheet')).toContainText('场地')
      if (ext === 'zip') await expect(dialog.locator('.read-archive')).toContainText('项目预算.xlsx')
      if (ext === 'jpg') await dialog.locator('.picture-full.ready').waitFor()
      if (ext === 'pdf') await dialog.locator('.pdf-page[aria-busy="false"] canvas').waitFor()
      if (ext === 'glb') await dialog.locator('.model-preview[data-ready=true]').waitFor()
      if (ext === 'mp4') {
        const movie = dialog.locator('video')
        await movie.waitFor()
        await expect.poll(() => movie.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() })
        await expect(dialog.locator('.viewer-tools')).toHaveCount(0)
        await btn(page, '文件信息').tap()
        await page.locator('.file-inspector').waitFor()
        await btn(page, '文件信息').tap()
      }
      await screenCheck(dialog)
      if (ext === 'glb') await expect.poll(() => ink(page), { timeout: 15000 }).toBeGreaterThan(0.05)
      if (ext === 'jpg') {
        await checkControls()
        const picture = dialog.locator('.picture-stage')
        await expect.poll(() => picture.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() })
        await picture.tap()
        await expect(dialog.locator('.viewer-tools')).toHaveCSS('opacity', '0')
        await picture.tap()
        await expect(dialog.locator('.viewer-tools')).toHaveCSS('opacity', '1')
        await page.setViewportSize({ width: 320, height: 640 })
        await screenCheck(dialog)
        await checkControls()
      }
      await shot(page, 'fullscreen-' + ext)
      await page.setViewportSize({ width: 874, height: 402 })
      await screenCheck(dialog)
      if (ext === 'glb') await expect.poll(() => ink(page), { timeout: 15000 }).toBeGreaterThan(0.05)
      if (ext === 'jpg') {
        await expect
          .poll(() => dialog.locator('.picture-stage').boundingBox())
          .toEqual({ x: 0, y: 0, ...page.viewportSize() })
        await checkControls()
      }
      if (ext === 'pdf') await dialog.locator('.pdf-page[aria-busy="false"] canvas').waitFor()
      await shot(page, 'landscape-' + ext)
      await expect(btn(page, '放大窗口')).toHaveCount(0)
      if (ext === 'mp4') {
        const movie = dialog.locator('video')
        await expect.poll(() => movie.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() })
        await movie.evaluate(async (el) => {
          el.loop = true
          el.muted = true
          await el.play()
        })
        await expect(dialog.locator('.look-actions')).toHaveCSS('opacity', '0', { timeout: 8500 })
        await expect(dialog.locator('.media-heading')).toHaveCSS('opacity', '0')
        await shot(page, 'video-clean')
        await movie.evaluate((el) => el.pause())
        await expect(dialog.locator('.look-actions')).toHaveCSS('opacity', '1')
        await expect(dialog.locator('.media-heading')).toHaveCSS('opacity', '1')
      }
      await btn(page, '关闭').tap()
      await expect(dialog).toHaveCount(0)
      await page.setViewportSize({ width: 402, height: 874 })
      console.log('PASS', name)
    }
    await press(page, '返回')
  }
}

async function liveMedia({ page, desk, shot }) {
  const calls = []
  desk.on('request', (r) => {
    if (r.url().includes('/motion?')) calls.push(r.url().split('?')[1])
  })
  await press(desk, '下载')
  await desk.locator('.file-row .live-mark').first().waitFor()
  await expect(desk.locator('.file-row .live-mark')).toHaveCount(1)
  expect(calls.length).toBe(0)
  await press(desk, '潮汐.JPG')
  await desk.locator('.live-toggle').waitFor()
  const stage = desk.locator('.picture-stage')
  await stage.hover()
  await expect(desk.locator('video.live-layer')).toHaveCount(1)
  expect(calls.some((v) => v.includes('mode=video'))).toBeFalsy()
  await shot(desk, 'before-live')
  await desk.mouse.down()
  await desk.locator('.live-layer.ready').first().waitFor()
  await shot(desk, 'live')
  await desk.mouse.up()
  await expect(desk.locator('.live-layer.ready')).toHaveCount(0)
  await desk.locator('.live-toggle').click()
  await desk.locator('.live-layer.ready').first().waitFor()
  await desk.keyboard.press('Escape')
  expect(calls.length).toBeGreaterThan(0)
  // Simulate a browser without a decoder. The server's sampled stills
  // are silent and can be stopped or replayed without another request.
  const movie = /\/motion\?.*mode=video/
  await desk.route(movie, (r) => r.fulfill({ status: 415, body: '' }))
  await press(desk, '潮汐.JPG')
  const play = desk.locator('.viewer-tools .live-toggle')
  await play.waitFor()
  await stage.hover()
  await play.click()
  const preview = desk.locator('img.live-layer.ready')
  await expect(preview).toBeVisible({ timeout: 22000 })
  const firstFrame = await preview.getAttribute('src')
  await expect(preview).not.toHaveAttribute('src', firstFrame)
  await expect(desk.locator('.live-sound')).toHaveCount(0)
  await stage.hover()
  await shot(desk, 'live-frames')
  await play.click()
  await expect(preview).toHaveCount(0)
  await play.click()
  await expect(preview).toBeVisible()
  expect(calls.filter((call) => call.includes('mode=frames'))).toHaveLength(1)
  await desk.keyboard.press('Escape')
  await desk.unroute(movie)
  await page.getByText('Windows-PC').first().tap()
  await press(page, '下载')
  await press(page, '潮汐.JPG')
  await page.locator('.live-toggle').waitFor()
  await page.locator('.live-toggle').tap()
  await page.locator('.live-layer.ready').first().waitFor({ timeout: 18000 })
  const controls = await page.locator('.live-controls').boundingBox()
  const heading = await page.locator('.media-heading').boundingBox()
  expect(controls.y).toBeGreaterThan(heading.y + heading.height)
  expect(page.viewportSize().height - controls.y - controls.height).toBeLessThan(54)
  expect(controls.x + controls.width).toBeLessThanOrEqual(page.viewportSize().width - 10)
  expect(page.viewportSize().width - heading.x - heading.width).toBeLessThan(30)
  await shot(page, 'mobile-live')
  await expect(page.locator('.live-layer.ready')).toHaveCount(0, { timeout: 15000 })
  await btn(page, '关闭').tap()
  console.log('live PASS')
}

async function peerTransfer({ desk, shot }) {
  await press(desk, '下载')
  const right = async (name, action) => {
    await btn(desk, name).click({ button: 'right' })
    await desk.getByRole('menuitem', { name: action, exact: true }).click()
  }
  // A delayed scroll event must not dismiss a menu that was opened after
  // the scroll. Actually moving the file should still dismiss the menu.
  const list = desk.locator('.browse-scroll')
  await btn(desk, '计划.txt').click({ button: 'right' })
  const popup = desk.getByRole('menuitem', { name: '传输', exact: true })
  await expect(popup).toBeVisible()
  await list.dispatchEvent('scroll')
  await expect(popup).toBeVisible()
  await list.evaluate((el) => {
    el.scrollTop = el.scrollTop > 0 ? 0 : 24
  })
  await expect(popup).toHaveCount(0)
  await list.evaluate((el) => {
    el.scrollTop = 0
  })
  // The fixture files can have identical modification timestamps.
  // Use the grid so both drag endpoints are visible for every sort order.
  await press(desk, '网格视图')
  await expect(desk.locator('.files.grid')).toBeVisible()
  const dragFile = async (name, target) => {
    await expect(btn(desk, name)).toBeInViewport({ ratio: 0.98 })
    await expect(btn(desk, target)).toBeInViewport({ ratio: 0.98 })
    const a = await btn(desk, name).boundingBox(),
      b = await btn(desk, target).boundingBox()
    await desk.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await desk.mouse.down()
    await desk.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
    await expect(desk.locator('.drop-target')).toHaveCount(1)
    await shot(desk, 'drag')
    await desk.mouse.up()
  }
  await right('清单.txt', '收藏')
  await expect(btn(desk, '清单.txt').locator('.fav-mark')).toHaveCount(1)
  await dragFile('清单.txt', '归档')
  await expect(btn(desk, '清单.txt')).toHaveCount(0)
  await press(desk, '归档')
  await expect(btn(desk, '清单.txt')).toBeVisible()
  await expect(btn(desk, '清单.txt').locator('.fav-mark')).toHaveCount(1)
  await press(desk, '返回')
  console.log('PASS move and favorite')
  await right('计划.txt', '传输')
  const dialog = desk.getByRole('dialog', { name: '传输', exact: true })
  const hit = (name) => btn(dialog, name).click({ timeout: 20000 })
  await btn(dialog, 'MacBook Pro').waitFor()
  await shot(desk, 'choose')
  await hit('MacBook Pro')
  await hit('接收箱')
  await hit('归档')
  await dialog.getByText('没有子文件夹').waitFor()
  await shot(desk, 'folder')
  await hit('传输到这里')
  await btn(dialog, '完成').waitFor({ timeout: 20000 })
  await shot(desk, 'done')
  await hit('完成')
  await expect(btn(desk, '计划.txt')).toBeVisible()
  await right('计划.txt', '传输')
  for (const name of ['MacBook Pro', '接收箱', '归档', '传输到这里']) await hit(name)
  await expect(dialog.getByRole('alert')).toContainText('同名')
  await hit('关闭')
  console.log('PASS duplicate')
  await press(desk, '传输记录')
  await expect(btn(desk, '定位 · 计划.txt')).toBeEnabled({ timeout: 12000 })
  await shot(desk, 'record')
  await press(desk, '定位 · 计划.txt')
  await btn(desk, '计划.txt').waitFor({ timeout: 12000 })
  await shot(desk, 'target')
  await press(desk, '计划.txt')
  await expect(desk.locator('pre')).toHaveText('TailPool 计划.txt')
  console.log('PASS transfer and reveal destination')
}

async function batchAndTouch({ desk, page, shot }) {
  await press(desk, '下载')
  await btn(desk, '计划.txt').waitFor()
  const rowList = desk.locator('.files .file-row')
  const list = await rowList.evaluateAll((rows) =>
    rows.slice(1, 3).map((e) => {
      const r = e.getBoundingClientRect()
      return {
        name: e.querySelector('.open-item')?.getAttribute('aria-label'),
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
      }
    }),
  )
  const bounds = await desk.locator('.browse-scroll').boundingBox()
  expect(list.length).toBe(2)
  await desk.mouse.move(bounds.x + 5, list[0].y + list[0].h * 0.5)
  await desk.mouse.down()
  await desk.mouse.move(list[1].x + list[1].w * 0.35, list[1].y + list[1].h * 0.45, { steps: 14 })
  await shot(desk, 'marquee')
  await desk.mouse.up()
  await expect(desk.locator('.selected-count')).toHaveText('已选 2 项')
  await shot(desk, 'selected')
  await press(desk, '传输')
  const sendMany = async (p, count) => {
    const dialog = p.getByRole('dialog', { name: '传输', exact: true })
    for (const name of ['MacBook Pro', '接收箱']) await btn(dialog, name).click()
    await btn(dialog, '传输到这里').click()
    await expect(dialog.getByRole('status')).toContainText('已传输 ' + count + ' 个文件', { timeout: 14000 })
    await btn(dialog, '完成').click()
  }
  await sendMany(desk, 2)
  await press(desk, '传输记录')
  for (const item of list) await expect(btn(desk, '定位 · ' + item.name)).toBeEnabled({ timeout: 13000 })
  await shot(desk, 'two-transfers')
  console.log('PASS marquee transfer')
  await page.getByText('Windows-PC').first().tap()
  await press(page, '工作资料')
  const row = btn(page, '会议纪要.txt')
  await row.waitFor()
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
  const bar = page.locator('.floating')
  await bar.waitFor()
  await row.dispatchEvent('pointerup', touch)
  await expect(bar).toBeVisible()
  await expect(bar).toHaveAttribute('aria-orientation', 'vertical')
  await expect(bar.locator('[role=menuitem] > span')).toHaveText([
    '预览',
    '下载',
    '复制',
    '剪切',
    '收藏',
    '分享',
    '传输',
    '编辑',
    '重命名',
    '历史版本',
    '删除',
  ])
  await expect(bar.locator('button.red')).toContainText('删除')
  expect(
    await bar
      .locator('.pf-menu-body')
      .evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
  ).toEqual([0, 0])
  await shot(page, 'mobile-actions')
  await page.getByRole('menuitem', { name: '传输', exact: true }).tap()
  await page.getByRole('dialog', { name: '传输', exact: true }).waitFor()
  await shot(page, 'mobile-send')
  await sendMany(page, 1)
  await expect(btn(page, '会议纪要.txt')).toBeVisible()
  await press(page, '传输记录')
  await expect(btn(page, '定位 · 会议纪要.txt')).toBeVisible()
  await shot(page, 'mobile-record')
  console.log('PASS mobile transfer')
}

for (const check of [documents, mobileMedia, liveMedia, peerTransfer, batchAndTouch]) {
  await withLibrary(check)
  console.log('PASS ' + check.name)
}
