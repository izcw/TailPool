import { expect, test, type Locator, type Page } from '@playwright/test'
import { press, rendering } from '../scripts/test-rendering.mjs'

test.beforeEach(async ({ page }) => {
  await rendering(page)
})

const viewer = (page: Page) => page.locator('dialog.quick-look')
const action = (page: Page, name: string) => viewer(page).getByRole('button', { name, exact: true })

async function openFile(page: Page, isMobile: boolean, name: string) {
  const open = page.getByRole('button', { name, exact: true }).first()
  if (isMobile) await open.tap()
  else await open.dblclick()
  const dialog = viewer(page)
  await expect(dialog).toBeVisible()
  if (!isMobile) await dialog.locator('.viewer').hover()
  const close = action(page, '关闭')
  await expect(close).toBeVisible()
  // The dialog animates from the file. Sample all three bounds in the same frame.
  await expect(async () => {
    const bounds = await close.evaluate((el) => {
      const modal = el.closest('dialog')!
      const heading = modal.querySelector('.media-caption')!.getBoundingClientRect()
      const button = el.getBoundingClientRect()
      return {
        gap: button.left - heading.right,
        inset: modal.getBoundingClientRect().right - button.right,
      }
    })
    expect(bounds.gap).toBeGreaterThanOrEqual(-0.5)
    expect(bounds.inset).toBeLessThan(30)
  }).toPass({ timeout: 3000 })
}

async function selectText(locator: Locator, end = false) {
  await locator.evaluate((el, caret) => {
    const parent = el.closest('[contenteditable]') as HTMLElement
    parent.focus()
    const range = document.createRange()
    range.selectNodeContents(el)
    if (caret) range.collapse(false)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  }, end)
}

test('text preview and editing use one dialog, right-side close and fixed bottom actions', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-work')
  await openFile(page, isMobile, '会议纪要.txt')
  const dialog = viewer(page)
  await expect(dialog.locator('pre')).toContainText('项目会议纪要')
  for (const name of ['收藏', '下载', '编辑'])
    await expect(dialog.locator('.viewer-tools').getByRole('button', { name, exact: true })).toBeVisible()
  const title = dialog.locator('.sheet-title')
  await expect(title.getByRole('button', { name: '文件信息' })).toBeVisible()
  const expand = title.getByRole('button', { name: '放大窗口' })
  if (isMobile) await expect(expand).toHaveCount(0)
  else {
    // Both controls translate when idle. Compare them in a single frame.
    const { gap, offset } = await title.evaluate((header) => {
      const close = header.querySelector('.sheet-x')!.getBoundingClientRect()
      const expand = header.querySelector('.sheet-expand')!.getBoundingClientRect()
      return { gap: close.left - expand.right, offset: Math.abs(close.top - expand.top) }
    })
    expect(gap).toBeGreaterThanOrEqual(-0.5)
    expect(offset).toBeLessThan(1)
    await press(page, '放大窗口')
    await expect(dialog).toHaveClass(/maximized/)
    await press(page, '还原窗口')
    await expect(dialog).not.toHaveClass(/maximized/)
    // Restoring moves the window out from under the cursor.
    await dialog.locator('.viewer').hover()
  }
  const original = await dialog.elementHandle()
  await action(page, '收藏').click()
  await expect(action(page, '取消收藏')).toHaveAttribute('aria-pressed', 'true')
  await action(page, '取消收藏').click()
  await expect(action(page, '收藏')).toHaveAttribute('aria-pressed', 'false')
  const caption = await dialog.locator('.media-heading').boundingBox()
  const rect = await dialog.boundingBox()
  if (isMobile) {
    expect(rect).toEqual({ x: 0, y: 0, ...page.viewportSize() })
    await dialog.locator('pre').tap()
    await expect(dialog.locator('.viewer-tools')).toHaveCSS('opacity', '0')
    await dialog.locator('pre').tap()
  } else {
    await expect(dialog.locator('.viewer-tools')).toHaveCSS('opacity', '0')
    await dialog.locator('.viewer').hover({ position: { x: 40, y: 90 } })
  }
  await expect(dialog.locator('.viewer-tools')).toHaveCSS('opacity', '1')
  await action(page, '编辑').click()
  const editor = dialog.locator('textarea')
  await expect(editor).toBeVisible()
  expect(await dialog.boundingBox()).toEqual(rect)
  expect(await dialog.evaluate((el, prev) => el === prev, original)).toBe(true)
  expect(await dialog.locator('.media-heading').boundingBox()).toEqual(caption)
  await expect(dialog.locator('.md-tools')).toHaveCount(0)
  await editor.fill('未保存的修改')
  await action(page, '关闭').click()
  await action(page, '继续编辑').click()
  await expect(editor).toHaveValue('未保存的修改')
  await editor.press('Control+s')
  await expect(dialog).toHaveCount(0)
})

test('headless Markdown keeps selections, task state and Chinese edits across visual and source mode', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-downloads')
  await openFile(page, isMobile, '拍摄计划.md')
  const dialog = viewer(page)
  const rich = dialog.locator('.markdown-body')
  await expect(rich.locator('h1')).toHaveText('湖畔拍摄计划')
  await expect(rich.locator('blockquote')).toContainText('先拍远景')
  await expect(rich.locator('table tr')).toHaveCount(3)
  const original = await rich.elementHandle()
  const rect = await dialog.boundingBox()
  const title = await rich.locator('h1').boundingBox()
  await action(page, '编辑').click()
  await expect(rich).toHaveAttribute('contenteditable', 'true')
  await expect(dialog.locator('.viewer-tools .md-format')).toBeVisible()
  await expect(dialog.locator('.sheet-title .md-format')).toHaveCount(0)
  expect(await rich.evaluate((node, first) => node === first, original)).toBe(true)
  expect(await rich.locator('h1').boundingBox()).toEqual(title)
  expect(await dialog.boundingBox()).toEqual(rect)
  await expect(action(page, '保存')).toBeDisabled()
  const quote = rich.locator('blockquote p')
  await selectText(quote)
  await expect(action(page, '引用')).toHaveAttribute('aria-pressed', 'true')
  if (isMobile) await action(page, '加粗').tap()
  else await action(page, '加粗').click()
  await expect(quote.locator('strong')).toContainText('先拍远景')
  await action(page, '撤销').click()
  await expect(quote.locator('strong')).toHaveCount(0)
  await expect(action(page, '保存')).toBeDisabled()
  await action(page, '重做').click()
  await expect(quote.locator('strong')).toContainText('先拍远景')
  const task = rich.getByRole('checkbox').nth(1)
  const box = (await task.boundingBox())!
  const label = (await rich.locator('li[data-checked] p').nth(1).boundingBox())!
  expect(Math.abs(box.y + box.height / 2 - label.y - label.height / 2)).toBeLessThan(2)
  await task.check()
  await selectText(rich.locator('h1'), true)
  await page.keyboard.insertText(' · 第二版')
  await expect(rich.locator('h1')).toContainText('第二版')
  await action(page, 'Markdown 源码').click()
  const source = dialog.locator('textarea')
  const md = await source.inputValue()
  expect(md).toContain('# 湖畔拍摄计划 · 第二版')
  expect(md).toContain('> **日出前半小时的水面最平静，先拍远景。**')
  expect(md).toContain('- [x] 检查电池')
  expect(md.trimEnd() + '\n').toBe(md)
  await source.fill(md + '\n```ts\nconst value = 1\n```\n')
  await action(page, '所见即所得').click()
  await expect(rich.locator('pre code')).toContainText('const value')
  await action(page, '保存').click()
  await expect(dialog).toHaveCount(0)
  await openFile(page, isMobile, '拍摄计划.md')
  await expect(rich.locator('h1')).toContainText('第二版')
  await expect(task).toBeChecked()
  await expect(rich.locator('pre code')).toContainText('const value')
  await expect(dialog.locator('.md-tools')).toHaveCount(0)
})

test('Markdown writes links through its own controls, accepts typed shortcuts and handles an empty file', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-downloads')
  await openFile(page, isMobile, '拍摄计划.md')
  await action(page, '编辑').click()
  const dialog = viewer(page)
  const rich = dialog.locator('.markdown-body')
  await action(page, 'Markdown 源码').click()
  await dialog.locator('textarea').fill('')
  await action(page, '所见即所得').click()
  await expect(rich).toHaveAttribute('contenteditable', 'true')
  await rich.focus()
  await page.keyboard.type('# ')
  await page.keyboard.insertText('阅读清单')
  await expect(rich.locator('h1')).toHaveText('阅读清单')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('参考资料')
  const paragraph = rich.locator('p').first()
  await selectText(paragraph)
  await action(page, '插入链接').click()
  const link = dialog.getByLabel('链接地址')
  await link.fill('javascript:alert(1)')
  await expect(action(page, '应用链接')).toBeDisabled()
  await link.fill('https://example.invalid/guide')
  await action(page, '应用链接').click()
  await expect(paragraph.locator('a')).toHaveAttribute('href', 'https://example.invalid/guide')
  await action(page, 'Markdown 源码').click()
  expect(await dialog.locator('textarea').inputValue()).toContain('[参考资料](https://example.invalid/guide)')
})

test('phone keeps the Markdown caret and Save above a panned keyboard viewport', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile)
  await page.goto('/#/files/pc-downloads')
  await openFile(page, true, '拍摄计划.md')
  const dialog = viewer(page)
  await action(page, '编辑').tap()
  const rich = dialog.locator('.markdown-body')
  await expect(rich).toHaveAttribute('contenteditable', 'true')
  // WebKit on the test host has no OS soft keyboard. Send the visual viewport
  // offsets that Safari exposes when the software keyboard pans a focused page.
  await page.evaluate(() => {
    const viewport = window.visualViewport!
    Object.defineProperties(viewport, {
      height: { configurable: true, value: 462 },
      offsetTop: { configurable: true, value: 87 },
    })
    viewport.dispatchEvent(new Event('resize'))
    viewport.dispatchEvent(new Event('scroll'))
  })
  await expect.poll(() => dialog.boundingBox()).toEqual({ x: 0, y: 87, width: 402, height: 462 })
  const bar = (await dialog.locator('.viewer-tools').boundingBox())!
  const save = action(page, '保存')
  const box = (await save.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(549)
  expect(box.x + box.width).toBeLessThan(402)
  expect(bar.x).toBeGreaterThanOrEqual(0)
  await selectText(rich.locator('h1'), true)
  await page.keyboard.insertText(' · 草稿')
  await expect(save).toBeEnabled()
  await page.evaluate(() => {
    const viewport = window.visualViewport!
    Reflect.deleteProperty(viewport, 'height')
    Reflect.deleteProperty(viewport, 'offsetTop')
    viewport.dispatchEvent(new Event('resize'))
  })
  await expect.poll(() => dialog.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() })
  await save.tap()
  await expect(dialog).toHaveCount(0)
})

test('pasting Markdown into a paragraph keeps inline marks and does not execute pasted HTML', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-downloads')
  await openFile(page, isMobile, '拍摄计划.md')
  await action(page, '编辑').click()
  const rich = viewer(page).locator('.markdown-body')
  const paragraph = rich.locator('blockquote p')
  await selectText(paragraph, true)
  await rich.evaluate((el) => {
    const data = new DataTransfer()
    data.setData('text/plain', '**留意天气**')
    data.setData('text/html', '<img src="https://example.invalid/img.jpg" />')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(paragraph.locator('strong')).toHaveText('留意天气')
  await expect(rich.locator('img[src]')).toHaveCount(0)
  await action(page, 'Markdown 源码').click()
  const value = await viewer(page).locator('textarea').inputValue()
  expect(value).toContain('先拍远景。**留意天气**')
})

test('a missing editor chunk still lets users read and edit the Markdown source', async ({
  page,
  isMobile,
}) => {
  await page.route('**/assets/MarkdownDocument-*.js', (route) => route.abort())
  await page.goto('/#/files/pc-downloads')
  await openFile(page, isMobile, '拍摄计划.md')
  const dialog = viewer(page)
  await expect(dialog.getByRole('alert')).toContainText('已切换为源码')
  await expect(dialog.locator('pre')).toContainText('# 湖畔拍摄计划')
  await action(page, '编辑').click()
  await dialog.locator('textarea').fill('## 保留我的修改')
  await action(page, '保存').click()
  await expect(dialog).toHaveCount(0)
  await openFile(page, isMobile, '拍摄计划.md')
  await expect(dialog.locator('pre')).toHaveText('## 保留我的修改')
})
