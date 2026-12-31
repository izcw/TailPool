import { expect } from '@playwright/test'
import { btn, press } from './test-rendering.mjs'

export async function documents({ desk, page, shot }) {
  // One real temporary, writable share seen by the server and by a second device.
  const external = []
  for (const client of [desk, page]) {
    await client.route('https://example.invalid/**', (route) => {
      external.push(route.request().url())
      return route.abort()
    })
  }
  await press(desk, '下载')
  await btn(desk, '计划.txt').click()
  const pane = desk.locator('.inspection-pane')
  await expect(pane).toHaveCount(0)
  await press(desk, '预览栏')
  await expect(btn(desk, '关闭预览栏')).toHaveCount(0)
  const bar = pane.locator('.inspector-bar')
  const firstBar = await bar.elementHandle()
  await expect(pane.locator('pre')).toHaveText('TailPool 计划.txt')
  for (const name of ['清单.txt', '预算.txt', 'README.md']) {
    await btn(desk, name).click()
    await expect(pane.locator('pre')).toHaveText('TailPool ' + name)
    expect(await bar.evaluate((el, original) => el === original, firstBar)).toBe(true)
  }

  await press(desk, 'README.md')
  const dialog = desk.locator('dialog.quick-look')
  const body = dialog.locator('.markdown-body')
  await expect(body).toHaveText('TailPool README.md')
  const original = await dialog.elementHandle()
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const rect = await dialog.boundingBox()
  await press(desk, '编辑')
  await expect(body).toHaveAttribute('contenteditable', 'true')
  expect(await dialog.boundingBox()).toEqual(rect)
  expect(await dialog.evaluate((el, first) => el === first, original)).toBe(true)
  await press(desk, 'Markdown 源码')
  const source = dialog.locator('textarea')
  const header = '---\ntitle: 拍摄计划\n---\n\n'
  const text =
    header +
    [
      '# 湖畔拍摄计划',
      '周六清晨在 **东岸码头** 集合。',
      '- [ ] 确认路线\n- [x] 备份照片',
      '> 先拍远景。',
      '| 地点 | 镜头 |\n| --- | --- |\n| 东岸码头 | 24 mm |',
      '```json\n{"iso": 100}\n```',
      '![潮汐](./潮汐.JPG)',
      '![外部图片](https://example.invalid/tracker.jpg)',
      '<img src="https://example.invalid/raw.png">',
      '[不安全链接](javascript:alert(1))',
    ].join('\n\n') +
    '\n'
  await source.fill(text)
  await press(desk, '所见即所得')
  await expect(body.locator('h1')).toHaveText('湖畔拍摄计划')
  await expect(body.locator('strong')).toHaveText('东岸码头')
  await expect(body.locator('td').last()).toHaveText('24 mm')
  await expect(body.locator('pre code')).toContainText('"iso"')
  await expect(body.locator('img[src]')).toHaveCount(1)
  await expect(body.locator('.md-image-alt')).toHaveText('外部图片')
  await expect(body.locator('a[href^="javascript:"]')).toHaveCount(0)
  await expect
    .poll(() => body.locator('img[src]').evaluate((el) => el.naturalWidth), { timeout: 12000 })
    .toBeGreaterThan(0)
  await body.getByRole('checkbox').first().check()
  await expect(body.getByRole('checkbox').first()).toBeChecked()
  await shot(desk, 'edit-markdown')
  await desk.keyboard.press('Control+s')
  await expect(dialog).toHaveCount(0, { timeout: 14000 })

  await page.getByText('Windows-PC').first().tap()
  await press(page, '下载')
  await press(page, 'README.md')
  const remote = page.locator('dialog.quick-look')
  await expect(remote.locator('h1')).toHaveText('湖畔拍摄计划')
  await expect(remote.getByRole('checkbox').first()).toBeChecked()
  await press(page, 'Markdown 源码')
  const saved = await remote.locator('pre').textContent()
  expect(saved.startsWith(header)).toBe(true)
  expect(saved).toContain('- [x] 确认路线')
  expect(saved).toContain('![潮汐](./潮汐.JPG)')
  expect(saved).toContain('![外部图片](https://example.invalid/tracker.jpg)')
  await press(page, '所见即所得')
  await press(page, '编辑')
  await remote.getByRole('checkbox').first().uncheck()
  await press(page, '关闭')
  await press(page, '取消')
  await expect(remote.getByRole('checkbox').first()).not.toBeChecked()
  await press(page, '保存')
  await expect(remote).toHaveCount(0)
  await press(desk, 'README.md')
  await expect(body.getByRole('checkbox').first()).not.toBeChecked()
  // Let the desktop controls fully disappear before approaching Close.
  // A real pointer move must bring them back for a normal, unforced click.
  await expect(dialog.locator('.media-heading')).toHaveCSS('opacity', '0', { timeout: 10000 })
  await press(desk, '关闭')
  await expect(dialog).toHaveCount(0)
  expect(external).toEqual([])
}
