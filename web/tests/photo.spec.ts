import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { press, rendering } from '../scripts/test-rendering.mjs'

test.beforeEach(async ({ page }) => {
  await rendering(page)
})

function photoUI(page: Page) {
  const dialog = page.getByRole('dialog')
  return {
    dialog,
    stage: dialog.locator('.picture-stage'),
    controls: dialog.locator('.viewer-tools'),
    percent: dialog.locator('.look-percent'),
    button: (name: string) => dialog.getByRole('button', { name, exact: true }),
  }
}

async function barsInsideFrame(page: Page) {
  const { dialog } = photoUI(page)
  const mobile = await dialog.evaluate((el) => el.classList.contains('mobile-viewer'))
  if (mobile) await expect(dialog.locator('.media-step')).toHaveCount(0)
  const selectors = [
    '.media-heading',
    ...(mobile ? [] : ['.media-step.previous', '.media-step.next']),
    '.viewer-tools',
  ]
  // Read all four controls in the same frame. Multiple round trips can
  // outlast the desktop's two-second idle timeout on a busy renderer.
  await Promise.all(selectors.map((name) => expect(dialog.locator(name)).toHaveCSS('opacity', '1')))
  const { rect, bars, caption, close, expand } = await dialog.evaluate(async (root, names) => {
    const find = (selector: string) => root.querySelector<HTMLElement>(selector)!
    const controls = names.map(find)
    await Promise.allSettled(controls.flatMap((bar) => bar.getAnimations().map((a) => a.finished)))
    const bounds = (el: Element) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return { x, y, width, height }
    }
    const full = root.querySelector('.media-heading .sheet-expand')
    return {
      rect: bounds(find('.picture-stage')),
      caption: bounds(find('.media-heading .media-caption')),
      close: bounds(find('.media-heading .sheet-x')),
      expand: full && bounds(full),
      bars: controls.map((el, i) => ({
        name: names[i],
        box: bounds(el),
        overflow: el.scrollWidth - el.clientWidth,
        opacity: getComputedStyle(el).opacity,
      })),
    }
  }, selectors)
  for (const { name, box, overflow, opacity } of bars) {
    expect(opacity).toBe('1')
    if (name === '.media-heading') {
      expect(close.x).toBeGreaterThanOrEqual(caption.x + caption.width - 0.5)
      if (!mobile) {
        if (!expand) throw Error('Missing full screen control')
        expect(expand.x).toBeGreaterThanOrEqual(caption.x + caption.width - 0.5)
        expect(expand.x + expand.width).toBeLessThanOrEqual(close.x + 0.5)
        expect(Math.abs(expand.y - close.y)).toBeLessThan(1)
      }
      expect(box.y - rect.y).toBeLessThan(40)
      expect(rect.x + rect.width - box.x - box.width).toBeLessThan(40)
    }
    if (name.includes('media-step')) {
      expect(Math.abs(box.y + box.height / 2 - rect.y - rect.height / 2)).toBeLessThan(1)
      if (name.includes('previous')) expect(box.x - rect.x).toBeLessThan(40)
      else expect(rect.x + rect.width - box.x - box.width).toBeLessThan(40)
    }
    expect(box.x).toBeGreaterThan(rect.x)
    expect(box.y).toBeGreaterThan(rect.y)
    expect(box.x + box.width).toBeLessThan(rect.x + rect.width)
    expect(box.y + box.height).toBeLessThan(rect.y + rect.height)
    expect(overflow).toBeLessThanOrEqual(1)
  }
}

test.beforeEach(async ({ page, isMobile }) => {
  await page.goto('/#/files/pc-photos')
  const row = page.locator('[data-row="pc-lake"] .open-item').first()
  if (isMobile) await row.tap()
  else await row.dblclick()
  await expect(page.locator('.picture-full.ready')).toBeVisible()
  await page
    .getByRole('dialog')
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => {}))
})

test('desktop hides idle photo controls without resizing the photo or intercepting pointer input', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile)
  const { dialog, stage, controls, button } = photoUI(page)
  await expect(controls).toHaveCSS('opacity', '0')
  await expect(dialog.locator('.look-actions')).toHaveCount(0)
  await expect(controls.locator('.photo-actions button')).toHaveCount(2)
  await stage.hover()
  await barsInsideFrame(page)
  const frame = await stage.boundingBox()
  const close = (await button('关闭').boundingBox())!
  await expect(controls).toHaveCSS('opacity', '0')
  for (const selector of ['.media-heading', '.media-step.previous', '.media-step.next', '.viewer-tools']) {
    await expect(dialog.locator(selector)).toHaveCSS('opacity', '0')
    await expect(dialog.locator(selector)).toHaveCSS('pointer-events', 'none')
  }
  expect(await stage.boundingBox()).toEqual(frame)
  expect(
    await page.evaluate(
      ({ x, y, width, height }) =>
        !!document.elementFromPoint(x + width / 2, y + height / 2)?.closest('.picture-stage'),
      close,
    ),
  ).toBe(true)
  await page.mouse.move(20, 20)
  await expect(controls).toHaveCSS('opacity', '0')
  await stage.hover()
  await barsInsideFrame(page)
  await page.mouse.move(20, 20)
  await expect(controls).toHaveCSS('opacity', '0')
  await page.keyboard.press('Tab')
  await expect(controls).toHaveCSS('opacity', '1')
  await expect(button('关闭')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('expand and restore sit immediately before close in the desktop caption', async ({ page, isMobile }) => {
  test.skip(isMobile)
  const { dialog, stage, controls, button } = photoUI(page)
  await stage.hover()
  await expect(controls.locator('.sheet-expand')).toHaveCount(0)
  const { width, height } = (await dialog.boundingBox())!
  await button('放大窗口').click()
  await expect(dialog).toHaveClass(/maximized/)
  await stage.hover()
  await barsInsideFrame(page)
  await button('还原窗口').click()
  await expect(dialog).not.toHaveClass(/maximized/)
  await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(width)
  expect((await dialog.boundingBox())!.height).toBe(height)
  await stage.hover()
  await button('关闭').click()
  await expect(dialog).toHaveCount(0)
})

test('wheel zoom tracks the pointer, clamps both ends and leaves the inspector scrollable', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile)
  const { stage, percent, button, dialog } = photoUI(page)
  const frame = (await stage.boundingBox())!
  const x = Math.round(frame.x + frame.width * 0.7),
    y = Math.round(frame.y + frame.height * 0.33)
  const image = dialog.locator('.picture-full.ready').first()
  const before = (await image.boundingBox())!
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, -100)
  await expect(percent).toHaveText('120%')
  const after = (await image.boundingBox())!
  expect(Math.abs(x - after.x - (x - before.x) * 1.2)).toBeLessThan(1)
  expect(Math.abs(y - after.y - (y - before.y) * 1.2)).toBeLessThan(1)
  await page.mouse.wheel(0, 100)
  await expect(percent).toHaveText('100%')
  await expect(button('缩小')).toBeDisabled()
  expect(await image.boundingBox()).toEqual(before)
  // Events in one frame must accumulate. The browser's own zoom/scroll
  // should be cancelled even at the limits.
  const burst = (deltaY: number) =>
    stage.evaluate(
      (node, { x, y, deltaY }) =>
        Array.from(
          { length: 12 },
          () =>
            !node.dispatchEvent(
              new WheelEvent('wheel', { clientX: x, clientY: y, deltaY, cancelable: true, bubbles: true }),
            ),
        ).every(Boolean),
      { x, y, deltaY },
    )
  expect(await burst(-130)).toBe(true)
  await expect(percent).toHaveText('600%')
  await expect(button('放大')).toBeDisabled()
  expect(await burst(130)).toBe(true)
  await expect(percent).toHaveText('100%')
  await press(page, '向右旋转')
  await stage.hover()
  await page.mouse.wheel(0, -200)
  await expect(percent).toHaveText('144%')
  await press(page, '适应窗口')
  await expect(percent).toHaveText('100%')
  await press(page, '文件信息')
  await barsInsideFrame(page)
  const inspector = dialog.locator('.file-inspector')
  await inspector.hover()
  await page.mouse.wheel(0, 250)
  expect(
    await inspector.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.dispatchEvent(
        new WheelEvent('wheel', {
          clientX: r.x + 20,
          clientY: r.y + 25,
          deltaY: -100,
          bubbles: true,
          cancelable: true,
        }),
      )
    }),
  ).toBe(true)
  await expect(percent).toHaveText('100%')
  await press(page, '文件信息')
  await page.keyboard.press('=')
  await expect(percent).toHaveText('150%')
  await page.keyboard.press('0')
  await expect(percent).toHaveText('100%')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('a touch tap toggles both bars, while a double tap, drag or swipe leaves their state alone', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile)
  const { stage, controls, dialog, percent, button } = photoUI(page)
  await page.waitForTimeout(2250)
  await barsInsideFrame(page)
  const frame = await stage.boundingBox()
  await stage.tap()
  await expect(controls).toHaveCSS('opacity', '0')
  await expect(dialog.locator('.media-heading')).toHaveCSS('opacity', '0')
  await expect(dialog.locator('.media-step')).toHaveCount(0)
  expect(await stage.boundingBox()).toEqual(frame)
  const x = frame!.x + frame!.width / 2,
    y = frame!.y + frame!.height / 2
  await page.touchscreen.tap(x, y)
  await page.touchscreen.tap(x, y)
  await expect(percent).toHaveText('200%')
  const touch = (type: string, dx: number, pointerId = 7) =>
    stage.dispatchEvent(type, {
      isPrimary: pointerId === 7,
      pointerId,
      pointerType: 'touch',
      clientX: x + dx,
      clientY: y,
      button: 0,
    })
  await touch('pointerdown', 0)
  await touch('pointermove', 60)
  await touch('pointermove', 0)
  await touch('pointerup', 0)
  await page.waitForTimeout(300)
  await expect(controls).toHaveCSS('opacity', '0')
  await stage.tap()
  await expect(controls).toHaveCSS('opacity', '1')
  await button('适应窗口').tap()
  await expect(percent).toHaveText('100%')

  // Lift one finger after pinching, then drag with the remaining finger.
  // The gesture must not advance the gallery or toggle the controls.
  await touch('pointerdown', -40)
  await touch('pointerdown', 40, 8)
  await touch('pointermove', -80)
  await touch('pointermove', 80, 8)
  await expect(percent).toHaveText('200%')
  await touch('pointerup', 80, 8)
  await touch('pointermove', 0)
  await touch('pointerup', 0)
  await expect(dialog.locator('.media-caption small')).toHaveText(/1 \//)
  await expect(controls).toHaveCSS('opacity', '1')
  expect(await stage.boundingBox()).toEqual(frame)
  await button('适应窗口').tap()
  await expect(percent).toHaveText('100%')
  await touch('pointerdown', 65)
  await touch('pointermove', -65)
  await expect(dialog.locator('.photo-neighbor canvas.ready')).toBeVisible()
  await expect(dialog.locator('.media-caption small')).toHaveText(/1 \//)
  const next = await dialog.locator('.photo-neighbor').boundingBox()
  const current = await stage.locator('.picture-full.ready').boundingBox()
  expect(current!.x).toBeCloseTo(frame!.x - 130)
  expect(next!.x).toBeCloseTo(current!.x + frame!.width)
  await touch('pointerup', -65)
  await expect(dialog.locator('.media-caption small')).toHaveText(/2 \//)
  await expect(dialog.locator('.photo-neighbor')).toHaveCount(0)
  await expect(stage.locator('.picture-full.ready')).toBeVisible()
  for (const [dx, end] of [
    [23, 'pointerup'],
    [125, 'pointercancel'],
  ] as const) {
    await touch('pointerdown', 0)
    await touch('pointermove', dx)
    await expect(stage.locator('.photo-neighbor')).toBeVisible()
    await touch(end, dx)
    await expect(stage.locator('.photo-neighbor')).toHaveCount(0)
    await expect(dialog.locator('.media-caption small')).toHaveText(/2 \//)
    expect((await stage.locator('.picture-full.ready').boundingBox())!.x).toBeCloseTo(frame!.x)
  }
  await touch('pointerdown', -65)
  await touch('pointermove', 65)
  await expect(stage.locator('.photo-neighbor canvas.ready')).toBeVisible()
  await expect(dialog.locator('.media-caption small')).toHaveText(/2 \//)
  await touch('pointerup', 65)
  await expect(dialog.locator('.media-caption small')).toHaveText(/1 \//)
  await barsInsideFrame(page)
  await button('关闭').tap()
  await expect(dialog).toHaveCount(0)
})

test('touch preview opens full screen with safe controls in portrait and landscape', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile)
  const { button, stage } = photoUI(page)
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 375, height: 812 },
    { width: 874, height: 402 },
  ]) {
    await page.setViewportSize(viewport)
    await expect(stage).toBeVisible()
    await barsInsideFrame(page)
    await expect(button('放大窗口')).toHaveCount(0)
    await expect(button('还原窗口')).toHaveCount(0)
    await expect.poll(() => stage.boundingBox()).toEqual({ x: 0, y: 0, ...viewport })
  }
})
