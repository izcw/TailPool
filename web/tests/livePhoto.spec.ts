import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { zipSync } from 'fflate'
import { press, rendering } from '../scripts/test-rendering.mjs'

const still = readFileSync('public/samples/lake.jpg')
const clip = readFileSync('public/samples/waves.mp4')
const bundle = Buffer.from(zipSync({ 'IMG_1200.JPG': still, 'IMG_1200.MOV': clip }))
const metadata = Buffer.from(`GCamera:MicroVideoOffset="${clip.length}"`)
const tag = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, metadata.length + 2])
const embedded = Buffer.concat([tag, metadata, still.subarray(2), clip])

test('Live Photos play packed, embedded and paired clips without replacing the original', async ({
  page,
  isMobile,
}) => {
  await rendering(page)
  await page.goto('/#/files/pc-work')
  await expect(page.locator('[data-row=pc-notes]')).toBeVisible()
  const files: Record<string, Buffer> = {
    '晨光.LIVP': bundle,
    '山水.live': Buffer.concat([still, clip]),
    '天空.jpg': embedded,
    '海滩.JPG': still,
    '海滩.MOV': clip,
    '静态.jpg': still,
    '缺少视频.livephoto': Buffer.from(zipSync({ 'cover.jpg': still })),
  }
  await page
    .locator('input[type=file]')
    .setInputFiles(
      Object.entries(files).map(([name, buffer]) => ({ name, buffer, mimeType: 'application/octet-stream' })),
    )
  const dialog = page.locator('.photo-view[open]')
  const toggle = dialog.locator('.viewer-tools .live-toggle')
  const buttons = dialog.locator('.viewer-tools > [role=toolbar]')
  async function positions() {
    const stage = (await dialog.locator('.picture-stage').boundingBox())!
    const boxes = await buttons.evaluateAll((groups) =>
      groups.map((g) => {
        const { x, y, width, height } = g.getBoundingClientRect()
        return { x, y, width, height }
      }),
    )
    expect(boxes).toHaveLength(3)
    for (const [i, box] of boxes.entries()) {
      if (isMobile) expect(box.y + box.height / 2).toBeCloseTo(boxes[0].y + boxes[0].height / 2, 0)
      expect(box.x).toBeGreaterThanOrEqual(stage.x + 5)
      expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width - 5)
      for (const other of boxes.slice(0, i)) {
        expect(other.x + other.width <= box.x || other.y + other.height <= box.y).toBeTruthy()
      }
    }
    const live = boxes[2]
    expect(stage.y + stage.height - live.y - live.height).toBeLessThan(65)
    return boxes
  }
  for (const name of ['晨光.LIVP', '天空.jpg', '山水.live', '海滩.livp']) {
    await press(page, name)
    await expect(dialog.locator('img.picture-full.ready').first()).toBeVisible()
    await expect(toggle).toHaveAccessibleName('播放实况')
    const player = dialog.locator('video.live-layer')
    await expect(player).not.toHaveAttribute('src', /.+/)
    if (!isMobile) await dialog.locator('.picture-stage').hover()
    const tools = dialog.locator('.viewer-tools')
    await expect(tools).toHaveCSS('opacity', '1')
    await tools.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)))
    const before = await positions()
    if (isMobile) await toggle.tap()
    else await toggle.click()
    await expect(player).toHaveClass(/ready/, { timeout: 13000 })
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0)
    await expect(toggle).toHaveAccessibleName('停止实况')
    if (process.env.PF_TEST_NO_GL === '1')
      await expect(dialog.locator('.live-controls.live-active')).toHaveCSS(
        'background-color',
        'rgb(255, 213, 82)',
      )
    expect(await positions()).toEqual(before)
    if (name === '晨光.LIVP') {
      await dialog.locator('.live-sound').click()
      await expect(player).toHaveJSProperty('muted', false)
      await dialog.locator('.live-sound').click()
      await expect(player).toHaveJSProperty('muted', true)
    }
    await toggle.click()
    await expect(player).not.toHaveClass(/ready/)
    if (name === '晨光.LIVP' && isMobile) {
      const initial = page.viewportSize()!
      for (const [width, height] of [
        [320, 640],
        [350, 710],
        [360, 780],
        [375, 805],
        [390, 844],
        [430, 932],
        [844, 390],
      ]) {
        await page.setViewportSize({ width, height })
        await expect
          .poll(async () => Math.abs((await dialog.locator('.picture-stage').boundingBox())!.width - width))
          .toBeLessThan(0.5)
        const initialBoxes = await positions()
        if (width === 320) {
          await toggle.tap()
          await expect(player).toHaveClass(/ready/, { timeout: 13000 })
          expect(await positions()).toEqual(initialBoxes)
          await dialog.locator('.live-sound').tap()
          await expect(player).toHaveJSProperty('muted', false)
          await toggle.tap()
          await expect(toggle).toHaveAccessibleName('播放实况')
        }
      }
      await page.setViewportSize(initial)
    }
    if (name === '晨光.LIVP' && !isMobile) {
      const pending = page.waitForEvent('download')
      await press(page, '下载')
      const file = await pending
      expect(file.suggestedFilename()).toBe(name)
      expect(readFileSync(await file.path())).toEqual(bundle)
    }
    await press(page, '关闭')
    await expect(dialog).toHaveCount(0)
  }
  for (const name of ['静态.jpg', '缺少视频.livephoto']) {
    await press(page, name)
    await expect(dialog.locator('img.picture-full.ready').first()).toBeVisible()
    await expect(toggle).toHaveCount(0)
    await press(page, '关闭')
  }
})

test('One regular mobile upload imports Live Photos and ordinary files together', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile)
  await rendering(page)
  await page.goto('/#/files/pc-work')
  const photo = { name: 'IMG_0200.HEIC', mimeType: 'image/jpeg', buffer: still }
  const movie = { name: 'IMG_0200.MOV', mimeType: 'video/quicktime', buffer: clip }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const alone = '普通照片.jpg'
  await button('更多').tap()
  await expect(page.getByRole('menuitem', { name: '上传实况照片' })).toHaveCount(0)
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: '上传文件' }).tap()
  await (
    await picker
  ).setFiles([
    movie,
    photo,
    { ...photo, name: alone },
    { name: '相册.livp', mimeType: 'application/octet-stream', buffer: bundle },
  ])
  await expect(button('IMG_0200.livp')).toBeVisible()
  await expect(button(movie.name)).toHaveCount(0)
  await expect(button(photo.name)).toHaveCount(0)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  for (const live of ['IMG_0200.livp', '相册.livp']) {
    await press(page, live)
    await button('播放实况').tap()
    await expect(page.locator('video.live-layer.ready')).toBeVisible()
    await press(page, '关闭')
  }
  await press(page, alone)
  await expect(page.locator('img.picture-full.ready')).toBeVisible()
  await expect(button('播放实况')).toHaveCount(0)
  await press(page, '文件信息')
  await expect(button('补充实况视频')).toHaveCount(0)
})
