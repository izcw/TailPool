import { expect, test, type Page } from '@playwright/test'
import { rendering } from '../scripts/test-rendering.mjs'

test.beforeEach(async ({ page }) => {
  await rendering(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Stop only the shared-file transition, so measurements do not depend on
  // frame rate or how long a Playwright round trip takes.
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (keyframes, options) {
      const result = animate.call(this, keyframes, options)
      if (result.id.startsWith('preview-')) result.pause()
      return result
    }
  })
})

async function checkFlight(page: Page, id: string, exit = false) {
  const dialog = page.locator('.quick-look')
  await expect(dialog).toHaveAttribute('data-motion', exit ? 'closing' : 'opening')
  await expect(page.locator(`[data-preview-origin="${id}"]`).first()).toHaveCSS('opacity', '0')
  const distance = await dialog.evaluate(
    async (d, { id, exit }) => {
      const file = document.querySelector(`[data-preview-origin="${id}"] :is(.thumbnail,.paper)`)!
      const target = file.getBoundingClientRect()
      const anim = d.getAnimations().find((a) => a.id === (exit ? 'preview-close' : 'preview-open'))!
      await anim.ready
      const ms = Number(anim.effect!.getTiming().duration)
      const rect = (time: number) => {
        anim.currentTime = time
        const b = d.getBoundingClientRect()
        return { x: b.left + b.width / 2, y: b.top + b.height / 2, width: b.width, height: b.height }
      }
      const full = rect(exit ? 0 : ms)
      const at = rect(exit ? ms : 0)
      const mid = rect(ms / 2)
      return {
        delta: Math.max(
          Math.abs(at.x - target.left - target.width / 2),
          Math.abs(at.y - target.top - target.height / 2),
        ),
        size: Math.min(Math.abs(at.width - target.width), Math.abs(at.height - target.height)),
        grows: at.width < mid.width && mid.width < full.width,
        uniform: Math.abs(mid.width / full.width - mid.height / full.height),
        opacity: getComputedStyle(d).opacity,
        clip: getComputedStyle(d).clipPath,
      }
    },
    { id, exit },
  )
  expect(distance.delta).toBeLessThan(2)
  expect(distance.size).toBeLessThan(2)
  expect(distance.grows).toBe(true)
  expect(distance.uniform).toBeLessThan(0.01)
  expect(distance.opacity).toBe('1')
  expect(distance.clip).toContain('inset')
  await dialog.evaluate((d) =>
    d
      .getAnimations({ subtree: true })
      .filter((a) => a.id.startsWith('preview-'))
      .forEach((a) => a.finish()),
  )
  if (exit) await expect(dialog).toHaveCount(0)
  else await expect(dialog).not.toHaveAttribute('data-motion', 'opening')
  await expect(page.locator('[data-previewing]')).toHaveCount(0)
}

test('preview expands from the file and returns to the currently displayed thumbnail', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-photos')
  const lake = page.locator('[data-row="pc-lake"] .open-item').first()
  await lake.locator('img').evaluate((img: HTMLImageElement) => img.decode())
  if (isMobile) await lake.tap()
  else await lake.dblclick()
  await expect(page.locator('.picture-full.ready')).toBeAttached()
  await checkFlight(page, 'pc-lake')
  if (isMobile) {
    const stage = page.locator('.picture-stage')
    const swipe = (type: string, clientX: number) =>
      stage.dispatchEvent(type, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 7,
        clientX,
        clientY: 300,
        bubbles: true,
      })
    await swipe('pointerdown', 300)
    await swipe('pointermove', 112)
    await swipe('pointerup', 78)
  } else await page.keyboard.press('ArrowRight')
  await expect(page.locator('dialog.quick-look')).toHaveAttribute('aria-label', '海边日落.jpg')
  await expect(page.locator('.picture-full.ready')).toBeVisible()
  if (!isMobile) {
    await page.locator('.picture-stage').hover()
    await page.locator('.sheet-expand').click()
    await expect(page.locator('.quick-look')).toHaveClass(/maximized/)
    await page.locator('.picture-stage').hover()
    await page.locator('.sheet-x').click()
  } else await page.locator('.sheet-x').tap()
  await checkFlight(page, 'pc-sunset', true)
})

test('document preview and escape use the list icon, reduced motion skips both transitions', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-work')
  const note = page.locator('[data-row="pc-notes"] .open-item').first()
  const open = () => (isMobile ? note.tap() : note.dblclick())
  await open()
  await checkFlight(page, 'pc-notes')
  await page.keyboard.press('Escape')
  await checkFlight(page, 'pc-notes', true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open()
  const dialog = page.locator('dialog.quick-look')
  await expect(dialog).toBeVisible()
  await expect(dialog).not.toHaveAttribute('data-motion', 'opening')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('closing midway reverses in place, and a missing origin fades without leaving a layer behind', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-photos')
  const row = page.locator('[data-row="pc-lake"] .open-item').first()
  const open = () => (isMobile ? row.tap() : row.dblclick())
  await row.locator('img').evaluate((img: HTMLImageElement) => img.decode())
  await open()
  const dialog = page.locator('dialog.quick-look')
  await expect(dialog.locator('canvas.preview-origin')).toHaveCount(1)
  const trajectory = await dialog.evaluate(async (d) => {
    const layers = d.getAnimations({ subtree: true }).filter((a) => a.id.startsWith('preview-'))
    await Promise.all(layers.map((a) => a.ready))
    for (const a of layers) {
      a.currentTime = 145
      a.play()
    }
    const before = d.getBoundingClientRect().width
    d.querySelector<HTMLButtonElement>('.sheet-x')!.click()
    const after = d.getBoundingClientRect().width
    return { before, after, same: layers.every((a) => d.getAnimations({ subtree: true }).includes(a)) }
  })
  expect(trajectory.after).toBeCloseTo(trajectory.before, 0)
  expect(trajectory.same).toBe(true)
  await expect(dialog).toHaveCount(0)
  await open()
  await checkFlight(page, 'pc-lake')
  await row.evaluate((el) => (el.style.visibility = 'hidden'))
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveAttribute('data-motion', 'closing')
  const fading = await dialog.evaluate((el) => {
    const a = el.getAnimations().find((a) => a.id === 'preview-close')!
    const effect = a.effect as KeyframeEffect
    const frames = effect.getKeyframes()
    a.finish()
    return frames.every((k) => k.transform === undefined)
  })
  expect(fading).toBe(true)
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.preview-origin')).toHaveCount(0)
})
