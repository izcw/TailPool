import { test, expect, type Page, type Locator } from '@playwright/test'
import { press, rendering } from '../scripts/test-rendering.mjs'

test.beforeEach(async ({ page }) => {
  await rendering(page)
})

const button = (page: Page | Locator, name: string) =>
  page
    .getByRole('button', { name, exact: true })
    .or(page.getByRole('tab', { name, exact: true }))
    .or(page.getByRole('radio', { name, exact: true }))
const row = (page: Page, id: string) => page.locator(`[data-row="${id}"]`).first()
async function openItem(item: Locator) {
  if (await item.evaluate((el) => !!el.closest('.wide'))) await item.dblclick()
  else await item.click()
}
async function swipe(item: Locator, cancel = false) {
  const target = item.locator('.slide-contents')
  const init = { isPrimary: true, pointerType: 'touch', pointerId: 3, clientY: 200, bubbles: true }
  await target.dispatchEvent('pointerdown', { ...init, clientX: 274 })
  await target.dispatchEvent('pointermove', { ...init, clientX: 92 })
  await target.dispatchEvent(cancel ? 'pointercancel' : 'pointerup', { ...init, clientX: 70 })
}

test('Search is collapsed by default, retains the filter on return and restores keyboard focus', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-work')
  const box = page.getByRole('searchbox')
  await expect(button(page, '搜索')).toBeVisible()
  await expect(box).toHaveCount(0)
  await button(page, '搜索').click()
  await expect(box).toBeFocused()
  await box.press('Enter')
  await expect(box).toHaveCount(0)
  await page.keyboard.press(isMobile ? 'Meta+k' : 'Control+k')
  await expect(box).toBeFocused()
  await box.fill('项目')
  await box.press('Enter')
  await expect(button(page, '返回')).toBeVisible()
  await expect(row(page, 'pc-notes')).toHaveCount(0)
  await openItem(button(page, '项目'))
  await expect(button(page, '项目计划.txt')).toBeVisible()
  await expect(box).toHaveCount(0)
  await button(page, '返回').click()
  await expect(box).toHaveValue('项目')
  await expect(row(page, 'pc-notes')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(box).toBeFocused()
  await box.press('Escape')
  await expect(button(page, '搜索')).toBeFocused()
  await expect(button(page, '会议纪要.txt')).toBeVisible()
  await openItem(button(page, '项目'))
  await page.goBack()
  await expect(button(page, '会议纪要.txt')).toBeVisible()
  await page.goForward()
  await expect(button(page, '项目计划.txt')).toBeVisible()
})

test('Two cards per row on phones, persistent list switch and full width for names', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile)
  await page.goto('/')
  const cards = page.locator('.device-cards .device-hit')
  await expect(cards).toHaveCount(4)
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [402, 874],
    [430, 932],
    [874, 402],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction((w) => window.innerWidth === w, width)
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})))
    })
    const coords = await cards.evaluateAll((elements) =>
      elements.map((el) => {
        const rect = el.getBoundingClientRect()
        const name = el.querySelector('strong')!
        const address = el.querySelector('small')!
        return {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          fits: name.scrollWidth <= name.clientWidth + 1 && address.scrollWidth <= address.clientWidth + 1,
        }
      }),
    )
    expect(coords[0].top, 'aligned row at ' + width).toBeCloseTo(coords[1].top, 1)
    expect(coords[2].top).toBeGreaterThan(coords[0].bottom)
    expect(coords[1].left).toBeGreaterThan(coords[0].right)
    expect(coords[1].right).toBeLessThan(width)
    expect(coords.every((card) => card.fits)).toBe(true)
  }
  await page.setViewportSize({ width: 402, height: 874 })
  await button(page, '列表视图').tap()
  await page.reload()
  await expect(page.locator('.device-lines .device-hit')).toHaveCount(4)
  await button(page, '卡片视图').tap()
  await expect(cards).toHaveCount(4)
})

test('Glass popups have no native frame on their first visible paint', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#/files/pc-work')
  const checkOpening = async (trigger: Locator) => {
    // The finished glass can hide the browser border. Sample before it settles.
    const [frame] = await Promise.all([
      page.evaluate(
        () =>
          new Promise<{ width: string; fallback: boolean }>((resolve) => {
            const sample = () => {
              const popup = document.querySelector('[data-glass-popup]')
              if (!popup?.getClientRects().length) return requestAnimationFrame(sample)
              resolve({
                width: getComputedStyle(popup).borderWidth,
                fallback: popup.hasAttribute('data-glass-off'),
              })
            }
            requestAnimationFrame(sample)
          }),
      ),
      trigger.click({ timeout: 45000 }),
    ])
    expect(frame.width).toBe(frame.fallback ? '1px' : '0px')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-glass-popup]')).toBeHidden({ timeout: 15000 })
  }
  await checkOpening(button(page, '更多'))
  if (!isMobile) await checkOpening(button(page, '新建'))
  await button(page, '设置').click()
  await button(page, '深色').click()
  await checkOpening(page.getByRole('combobox').first())
})

test('Switching the selected file keeps the inspector and toolbar still', async ({ page, isMobile }) => {
  test.skip(isMobile)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#/files/pc-work')
  await row(page, 'pc-notes').locator('.open-item').click()
  const pane = page.locator('.inspection-pane')
  const toggle = button(page, '预览栏')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(pane).toHaveCount(0)
  await expect(row(page, 'pc-notes')).toHaveClass(/is-inspected/)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(button(pane, '关闭预览栏')).toHaveCount(0)
  await expect(pane.locator('pre')).toContainText('项目会议纪要')
  await expect(pane).toHaveCSS('animation-name', 'none')
  const bar = pane.locator('.inspector-bar')
  const firstBar = await bar.elementHandle()
  const bounds = await pane.boundingBox()
  await pane.getByText('基础信息').click()
  for (const id of ['pc-report', 'pc-projects', 'pc-budget', 'pc-notes']) {
    const file = row(page, id).locator('.open-item')
    await file.click()
    await expect(pane.locator('.preview-name')).toHaveText((await file.getAttribute('aria-label'))!)
    expect(await bar.evaluate((el, first) => el === first, firstBar)).toBe(true)
    expect(await pane.boundingBox()).toEqual(bounds)
    await expect(pane.locator('details').first()).toHaveJSProperty('open', false)
    if (id !== 'pc-notes') await expect(pane.locator('pre')).toHaveCount(0)
  }
  await expect(pane.locator('pre')).toContainText('项目会议纪要')
  await page.keyboard.press('Escape')
  await expect(pane).toContainText('选择文件或文件夹查看详情')
  await page.keyboard.press('Control+a')
  await expect(pane).toContainText('已选择 4 项')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(pane).toContainText('选择文件或文件夹查看详情')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await row(page, 'pc-notes').locator('.open-item').click()
  await expect(pane).toHaveCount(0)
})

test('Compact desktop actions, menu focus and narrow window layout', async ({ page, isMobile }) => {
  test.skip(isMobile)
  await page.goto('/#/files/pc-work')
  const notes = row(page, 'pc-notes')
  const more = button(page, '更多')
  await expect(page.locator('.crumbs h1')).toHaveCSS('font-size', '13px')
  await expect(page.getByRole('heading', { name: '文件', exact: true })).toHaveCount(0)
  await expect(notes.locator('.paper b')).toHaveText('TXT')
  await expect(notes.locator('.paper svg')).toHaveCount(0)
  await expect(notes.locator('.item-title')).toHaveCSS('font-size', '12px')
  await expect(page.locator('.side-nav svg').first()).toHaveCSS('width', '18px')
  await more.click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await more.click()
  await expect(menu).toHaveCount(0)
  await more.focus()
  await page.keyboard.press('Enter')
  const items = menu.getByRole('menuitem', { disabled: false })
  await expect(items.first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(items.last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(items.first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(items.last()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await page.locator('input[type=file]').setInputFiles({
    name: '这是一个名称很长的文件'.repeat(6) + '.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('data'),
  })
  const file = page.getByRole('button', { name: /^这是一个名称很长/ })
  await expect(file).toBeVisible()
  await button(page, '搜索').click()
  await page.getByRole('searchbox').fill('很长')
  for (const width of [821, 930, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 })
    const head = page.locator('.desktop-head')
    const centers = await head
      .locator('.pf-search-field, .pf-view-tools, [aria-label="新建"], [aria-label="预览栏"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const { top, height } = node.getBoundingClientRect()
          return top + height / 2
        }),
      )
    expect(centers.length).toBeGreaterThanOrEqual(3)
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(3)
    const overflows = await page
      .locator('.desktop-head, .browse-scroll, .app, .file-row, .head-commands')
      .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.className))
    expect(overflows, 'width=' + width).toEqual([])
    const title = await file.locator('.item-title').boundingBox()
    await expect(page.locator('.file-row .entry-more')).toHaveCount(0)
    expect(title!.x + title!.width).toBeLessThanOrEqual(width)
  }
  await button(page, '折叠侧栏').click()
  await page.reload()
  await expect(page.locator('.collapsed .side-nav button')).toHaveCount(5)
  await button(page, '展开侧栏').click()
  await expect(page.locator('.collapsed')).toHaveCount(0)
})

test('Swipe toggles persistent favorites, cancels safely and honors read-only permission', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile)
  await page.goto('/#/files/pc-work')
  const note = row(page, 'pc-notes')
  const card = note.locator('.slide-contents')
  const touch = { isPrimary: true, pointerId: 3, pointerType: 'touch', clientY: 219, bubbles: true }
  const parts = note.locator('.slide-contents,.art-frame,.item-label,.item-title,.meta')
  const positions = () =>
    parts.evaluateAll((els) =>
      els.map((e) => [
        e.getBoundingClientRect().left,
        e.getBoundingClientRect().width,
        getComputedStyle(e).opacity,
      ]),
    )
  // Wait for fonts, the initial route and the scroll viewport to settle
  // before using a CSS-pixel baseline for the drag.
  await expect(card).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await card.click({ trial: true })
  const original = await positions()
  expect(original).toHaveLength(5)
  await card.dispatchEvent('pointerdown', { ...touch, clientX: 266 })
  await card.dispatchEvent('pointermove', { ...touch, clientX: 211 })
  await expect
    .poll(positions)
    .toEqual(original.map(([x, width, opacity]) => [Number(x) - 55, width, opacity]))
  await card.dispatchEvent('pointercancel', { ...touch, clientX: 211 })
  await expect.poll(positions).toEqual(original)
  await swipe(note, true)
  await expect(note.locator('.swipe-actions')).toHaveCount(0)
  // Browser retargets the pointer to the following row mid-gesture.
  const neighbor = note.locator('xpath=following-sibling::*[1]').locator('.slide-contents')
  await card.dispatchEvent('pointerdown', { ...touch, clientX: 275 })
  await card.dispatchEvent('pointermove', { ...touch, clientX: 245 })
  const lower = { ...touch, clientY: 315, clientX: 147 }
  await neighbor.dispatchEvent('pointermove', lower)
  await neighbor.dispatchEvent('pointerup', { ...lower, pointerId: 99 })
  await expect(card).toHaveClass(/dragging/)
  await expect
    .poll(positions)
    .toEqual(original.map(([x, width, opacity]) => [Number(x) - 128, width, opacity]))
  await neighbor.dispatchEvent('pointerup', lower)
  await expect(card).not.toHaveClass(/dragging/)
  await expect(neighbor).not.toHaveClass(/dragging/)
  await expect(note.locator('.swipe-action.favorite')).toHaveAccessibleName('收藏')
  await expect(note.locator('.swipe-actions')).not.toContainText('旗标')
  await button(note, '收藏').tap()
  await expect(note.locator('.fav-mark')).toHaveCount(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button(page, '我的收藏').tap()
  await page.reload()
  await expect(note).toBeVisible()
  await swipe(note)
  await button(note, '取消收藏').tap()
  await expect(note).toHaveCount(0)
  await page.goto('/#/files/pc')
  const apps = row(page, 'pc-apps')
  await swipe(apps)
  await expect(button(apps, '删除')).toHaveCount(0)
  await button(apps, '收藏').tap()
  await button(page, '我的收藏').tap()
  await button(page, '软件').tap()
  await expect(button(page, '使用说明.txt')).toBeVisible()
  await button(page, '返回').tap()
  await expect(page).toHaveURL(/#\/favorites$/)
})

test('Current clipboard, manual draft and attachments are independent and opt-in', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }),
  )
  await page.goto('/#/clipboard')
  const editor = page.getByLabel('剪贴内容', { exact: true })
  await expect(editor).toHaveAttribute('rows', '3')
  expect(
    await editor.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)),
  ).toBeGreaterThanOrEqual(3)
  const stack = page.locator('.clip-stack')
  const current = page.locator('.clip-current')
  const note = '仅用于手动发送的便签'
  const url = 'https://example.org/folder'
  await expect(button(page, '添加到共享记录')).toHaveCount(0)
  await expect(page.locator('.clip-compose')).toHaveCount(0)
  await editor.fill(note)
  await page.evaluate((value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    document.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, url)
  await expect(current).toContainText(url)
  expect((await editor.boundingBox())!.y).toBeLessThan((await current.boundingBox())!.y)
  await expect(stack.locator('article')).toHaveCount(0)
  const gap = await page
    .locator('.clip-note')
    .evaluate(
      (el) => el.getBoundingClientRect().top - el.previousElementSibling!.getBoundingClientRect().bottom,
    )
  expect(gap).toBeGreaterThanOrEqual(16)
  await page.locator('.clip-compose').hover()
  await button(page, '添加到共享记录').click()
  await expect(stack.locator('article')).toHaveCount(1)
  await expect(stack.locator('a')).toHaveAttribute('href', url)
  await expect(editor).toHaveValue(note)
  await expect(current).toHaveCount(0)
  await page.getByLabel('选择剪贴文件').setInputFiles(['public/samples/lake.jpg', 'public/samples/waves.mp4'])
  await button(page, '移除附件 · waves.mp4').click()
  await button(page, '我的收藏').click()
  await button(page, '快速剪贴板').click()
  await expect(editor).toHaveValue(note)
  await expect(button(page, '移除附件 · lake.jpg')).toBeVisible()
  await expect(stack).not.toContainText(note)
  await editor.press('Control+Enter')
  await expect(editor).toHaveValue('')
  await expect(stack.locator('article')).toHaveCount(3)
  await expect(stack).toContainText('lake.jpg')
  await expect(stack).toContainText(note)
  await expect(stack).not.toContainText('waves.mp4')
  await expect(button(page, '发送到剪贴板')).toBeDisabled()
  await editor.fill('留下草稿')
  await button(page, '清空').click()
  await button(page.getByRole('dialog'), '清空').click()
  await expect(stack.locator('article')).toHaveCount(0)
  await expect(editor).toHaveValue('留下草稿')
})

test('Editor prevents a dirty unload, saves with the keyboard and clears only confirmed history', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-work')
  await openItem(button(page, '会议纪要.txt'))
  await button(page, '编辑').click()
  const field = page.getByLabel('编辑内容')
  await field.fill('新文本')
  const guard = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  expect(await guard()).toBe(true)
  await field.press(isMobile ? 'Meta+s' : 'Control+s')
  await expect(field).toHaveCount(0)
  expect(await guard()).toBe(false)
  await openItem(button(page, '会议纪要.txt'))
  await expect(page.locator('pre')).toHaveText('新文本')
  const download = page.waitForEvent('download')
  await button(page, '下载').click()
  await (await download).delete()
  await button(page, '关闭').click()
  await button(page, '传输记录').click()
  await button(page, '清除记录').click()
  await button(page, '取消').click()
  await expect(page.locator('.transfer')).toHaveCount(1)
  await button(page, '清除记录').click()
  await button(page.getByRole('alertdialog'), '清除').click()
  await expect(page.locator('.transfer')).toHaveCount(0)
  await page.goto('/#/files/pc-work')
  await openItem(button(page, '会议纪要.txt'))
  await expect(page.locator('pre')).toHaveText('新文本')
})

test('Switching a long directory between list and grid keeps the visible files interactive', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc-work')
  await expect(button(page, '会议纪要.txt')).toBeVisible()
  const files = Array.from({ length: 82 }, (_, i) => ({
    name: 'record-' + String(i).padStart(3, '0') + '.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('example ' + i),
  }))
  await page.locator('input[type=file]').setInputFiles(files)
  const file = button(page, 'record-040.txt')
  await expect(page.locator('.long-list.list')).toBeVisible()
  await file.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect(file).toBeVisible()
  await expect(file).toBeInViewport()
  await expect(page.locator('#root')).toHaveJSProperty('scrollTop', 0)
  const before = await page.locator('.browse-scroll').evaluate((el) => el.scrollHeight)
  await button(page, '网格视图').click()
  await expect(page.locator('.long-list.grid')).toBeVisible()
  await expect(file).toBeInViewport()
  await expect(file).toBeVisible()
  if (isMobile) await file.tap()
  else await file.dblclick()
  await expect(page.locator('pre')).toHaveText('example 40')
  // Revealing the controls is part of the normal desktop interaction.
  await press(page, '关闭')
  await expect(page.locator('dialog.quick-look')).toHaveCount(0)
  await button(page, '列表视图').click()
  await expect(page.locator('.long-list.list')).toBeVisible()
  await expect.poll(() => page.locator('.browse-scroll').evaluate((el) => el.scrollHeight)).toBe(before)
  await expect(file).toBeInViewport()
  await expect(file).toBeVisible()
})

test('Self-contained 3D previews refuse dependent files before fetching them', async ({ page }) => {
  const otherFiles: string[] = []
  await page.route('**/missing-model-buffer.bin', async (route) => {
    otherFiles.push(route.request().url())
    await route.abort()
  })
  await page.goto('/#/files/pc-downloads')
  await expect(button(page, '赤帆.glb')).toBeVisible()
  const name = '引用资源.gltf'
  await page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'model/gltf+json',
    buffer: Buffer.from(
      JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ byteLength: 12, uri: 'missing-model-buffer.bin' }],
      }),
    ),
  })
  await openItem(button(page, name))
  const dialog = page.getByRole('dialog', { name, exact: true })
  await expect(dialog.getByRole('status')).toContainText('模型引用了外部资源')
  await expect(button(dialog, '下载文件')).toBeVisible()
  expect(otherFiles).toHaveLength(0)
})

test('Files return to each device’s own folder and copied originals stay unchanged', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile)
  await page.goto('/#/files/pc-work')
  const device = (id: string) => page.locator('.side-scroll [data-row="' + id + '"] .device-hit')
  const notes = row(page, 'pc-notes')
  await notes.locator('.open-item').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '复制', exact: true }).click()
  await button(page, '新建').click()
  await page.getByRole('menuitem', { name: '粘贴', exact: true }).click()
  await expect(button(page, '会议纪要 (2).txt')).toBeVisible()
  await expect(notes).toBeVisible()
  await row(page, 'pc-projects').locator('.open-item').dblclick()
  await button(page, '最近使用').click()
  await device('mac').click()
  await row(page, 'mac-photos').locator('.open-item').dblclick()
  await device('pc').click()
  await expect(page).toHaveURL(/#\/files\/pc-projects$/)
  await page.keyboard.press('Control+v')
  await expect(button(page, '会议纪要.txt')).toBeVisible()
  await button(page, '我的收藏').click()
  await device('mac').click()
  await expect(page).toHaveURL(/#\/files\/mac-photos$/)
  await device('pc').click()
  await expect(page).toHaveURL(/#\/files\/pc-projects$/)
  await button(page, '返回').click()
  await expect(notes).toBeVisible()
})

test('Mobile Devices tab restores the folder, filter and scroll until deliberately reselected', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile)
  await page.goto('/#/files/pc-work')
  const tab = (name: string) => page.getByRole('tab', { name, exact: true })
  await row(page, 'pc-projects').locator('.open-item').tap()
  await expect(row(page, 'pc-plans')).toBeVisible()
  await button(page, '搜索').tap()
  const search = page.getByRole('searchbox')
  await search.fill('计划')
  for (const menu of ['我的收藏', '快速剪贴板', '传输记录', '设置']) {
    await tab(menu).tap()
    await expect(tab(menu)).toHaveAttribute('aria-selected', 'true')
  }
  await tab('设备').tap()
  await expect(page).toHaveURL(/#\/files\/pc-projects$/)
  await expect(search).toHaveValue('计划')
  await expect(row(page, 'pc-plans')).toBeVisible()
  await button(page, '返回').tap()
  await expect(row(page, 'pc-notes')).toBeVisible()
  await page.getByLabel('选择本地文件').setInputFiles(
    Array.from({ length: 30 }, (_, i) => ({
      name: '项目记录-' + i + '.txt',
      buffer: Buffer.from('note'),
      mimeType: 'text/plain',
    })),
  )
  const scroller = page.locator('.browse-scroll')
  await expect(button(page, '项目记录-10.txt')).toBeAttached()
  const previous = await scroller.evaluate((el) => (el.scrollTop = 480))
  await tab('我的收藏').tap()
  await tab('设备').tap()
  await expect(page).toHaveURL(/#\/files\/pc-work$/)
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeCloseTo(previous, 0)
  await tab('设备').tap()
  await expect(page.locator('.device-cards .device-hit').first()).toBeVisible()
  await tab('设置').tap()
  await tab('设备').tap()
  await expect(page.locator('.device-cards .device-hit').first()).toBeVisible()
  await page.locator('.device-cards [data-row="mac"] .device-hit').tap()
  await row(page, 'mac-photos').locator('.open-item').tap()
  await tab('传输记录').tap()
  await tab('设备').tap()
  await expect(page).toHaveURL(/#\/files\/mac-photos$/)
})

test('Mobile navigation keeps large hit targets with finer icons and type', async ({ page, isMobile }) => {
  test.skip(!isMobile)
  await page.goto('/#/files/pc')
  const nav = page.locator('.mobile-tabs')
  await expect(nav.locator('[role=tab]')).toHaveCount(5)
  const first = nav.locator('[role=tab]').first()
  await expect(first).toHaveCSS('font-size', '10px')
  await expect(first.locator('svg')).toHaveCSS('width', '21px')
  await expect(first.locator('svg')).toHaveCSS('stroke-width', '1.6px')
  expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(button(page, '预览栏')).toHaveCount(0)
})

test('Frosted file icons catch light on interaction without moving the file name', async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#/files/pc-downloads')
  const item = row(page, 'pc-boat').locator('.open-item')
  const icon = item.locator('.paper')
  const sheet = icon.locator('.page-paper')
  await expect(icon.locator('b')).toHaveText('GLB')
  await expect(sheet).toHaveCSS('background-image', /url\(/)
  const reflection = () =>
    sheet.evaluate((el) => new DOMMatrix(getComputedStyle(el, '::before').transform).m41)
  await expect.poll(reflection).toBeLessThan(0)
  const title = item.locator('.item-title')
  const initial = await title.boundingBox()
  if (isMobile) {
    await item.focus()
  } else {
    await item.hover()
  }
  await expect.poll(reflection).toBeGreaterThan(0)
  expect(await title.boundingBox()).toEqual(initial)
  if (isMobile) {
    await item.blur()
  } else {
    await page.mouse.move(1, 1)
  }
  await expect.poll(reflection).toBeLessThan(0)
  if (!isMobile) {
    await item.click()
    await page.mouse.move(1, 1)
    await expect.poll(reflection).toBeGreaterThan(0)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(icon).toHaveCSS('transform', 'none')
  expect(
    await sheet.evaluate((el) => parseFloat(getComputedStyle(el, '::before').transitionDuration)),
  ).toBeLessThan(0.001)
})

test('Glass folders lift a centered stack of up to three actual files', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  for (const node of ['.device-item', '.slide-contents']) {
    const card = page.locator('.device-cards ' + node).first()
    await expect(card).toHaveCSS('background-image', 'none')
    await expect(card).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  }
  const device = page.locator('.device-cards [data-row="pc"] .device-hit').first()
  await device.click()
  const folder = row(page, 'pc-work').locator('.open-item')
  await expect(folder.locator('.folder-cover')).toBeVisible()
  const leaves = (id: string) => row(page, id).locator('.folder-leaf')
  await expect(leaves('pc-movies')).toHaveCount(1)
  await expect(leaves('pc-apps')).toHaveCount(2)
  await expect(leaves('pc-work')).toHaveCount(3)
  // Touch users and reduced-motion users can distinguish all three
  // counts at rest, without exposing partial labels.
  for (const id of ['pc-movies', 'pc-apps', 'pc-work']) {
    const edges = await row(page, id)
      .locator('.folder-art')
      .evaluate((art) => {
        const top = art.querySelector('.folder-cover')!.getBoundingClientRect().top
        return Array.from(art.querySelectorAll('.folder-leaf'), (leaf) => ({
          edge: top - leaf.getBoundingClientRect().top,
          opacity: getComputedStyle(leaf).opacity,
          label: getComputedStyle(leaf.querySelector('.leaf-type')!).opacity,
        }))
      })
    for (const [index, layer] of edges.entries()) {
      expect(layer.edge).toBeGreaterThan(index ? edges[index - 1].edge + 1 : 0)
      expect(layer.opacity).toBe('1')
      expect(layer.label).toBe('0')
    }
  }
  const photos = row(page, 'pc-photos').locator('.folder-leaf img.leaf-photo.ready')
  await expect(photos).toHaveCount(3)
  await expect(photos.first()).toHaveCSS('opacity', '1')
  await expect(photos.first()).toHaveCSS('filter', /blur\([1-9]/)
  expect(
    await leaves('pc-work').evaluateAll((elements) => elements.map((e) => e.getAttribute('data-file'))),
  ).toEqual(['项目报告.pdf', '会议纪要.txt', '项目预算.xlsx'])
  if (isMobile) {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await folder.tap()
    await expect(page).toHaveURL(/#\/files\/pc-work$/)
    return
  }

  const settled = () =>
    folder.evaluate(async (el) => {
      el.getBoundingClientRect()
      await Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished))
    })
  const bounds = () =>
    folder.evaluate((el) => {
      const cover = el.querySelector('.folder-cover')!
      // Probe the actual transformed corners. A bounding box alone also
      // accepts scaleX(), which moves both endpoints of the lower seam.
      const point = (left: number, top: number) => {
        const pin = document.createElement('span')
        pin.style.cssText = `position:absolute;left:${left}%;top:${top}%;width:0;height:0`
        cover.appendChild(pin)
        const { x, y } = pin.getBoundingClientRect()
        pin.remove()
        return { x, y }
      }
      const rect = (selector: string) => {
        const { x, y, width, height } = (selector ? el.querySelector(selector)! : el).getBoundingClientRect()
        return { x, y, width, height }
      }
      return {
        button: rect(''),
        label: rect('.item-label'),
        cover: rect('.folder-cover'),
        seam: [point(0, 100), point(100, 100)],
        lip: [point(0, 0), point(100, 0)],
        mark: rect('.folder-mark'),
        paper: ['.leaf-back', '.leaf-middle', '.leaf-front'].map(rect),
      }
    })
  await page.mouse.move(0, 0)
  await settled()
  const still = await bounds()
  await folder.hover()
  await settled()
  expect(await bounds()).toEqual(still)
  await page.mouse.move(0, 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await settled()
  const closed = await bounds()
  for (const [i, edge] of closed.paper.entries()) {
    expect(edge.y).toBeLessThan(closed.cover.y)
    expect(edge.y).toBeGreaterThan(i ? closed.paper[i - 1].y + 1 : closed.button.y)
  }
  await expect(leaves('pc-work').first()).toHaveCSS('opacity', '1')
  await folder.hover()
  await settled()
  const open = await bounds()
  expect(open.button).toEqual(closed.button)
  expect(open.label).toEqual(closed.label)
  for (const [i, corner] of open.seam.entries()) {
    expect(corner.x).toBeCloseTo(closed.seam[i].x, 1)
    expect(corner.y).toBeCloseTo(closed.seam[i].y, 1)
    expect(open.lip[i].y).toBeGreaterThan(closed.lip[i].y + 2)
  }
  const center = (r: { x: number; width: number }) => r.x + r.width / 2
  expect(open.lip[0].y).toBeCloseTo(open.lip[1].y, 1)
  expect((open.lip[0].x + open.lip[1].x) / 2).toBeCloseTo(center(closed.cover), 1)
  expect(center(open.mark)).toBeCloseTo(center(closed.mark), 1)
  expect(open.lip[0].x).toBeLessThan(closed.lip[0].x - 1)
  expect(open.lip[1].x).toBeGreaterThan(closed.lip[1].x + 1)
  await expect(folder.locator('.folder-stack')).not.toHaveCSS('clip-path', 'none')
  expect(open.cover.height).toBeLessThan(closed.cover.height * 0.89)
  expect(open.cover.y + open.cover.height).toBeLessThan(open.label.y)
  for (const [i, sheet] of open.paper.entries()) {
    const original = closed.paper[i]
    expect(sheet.x).toBeCloseTo(original.x, 1)
    expect(sheet.width).toBeCloseTo(original.width, 1)
    expect(sheet.y).toBeLessThan(original.y - 5)
    expect(sheet.y).toBeGreaterThan(i ? open.paper[i - 1].y + 6 : open.button.y + 10)
  }
  await page.mouse.move(0, 0)
  await settled()
  expect(await bounds()).toEqual(closed)
  await page.keyboard.press('Tab')
  await folder.focus()
  await settled()
  expect((await bounds()).paper[0].y).toBeLessThan(closed.paper[0].y - 12)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/files\/pc-work$/)
})

test('Glass photo folders gradually reveal their already loaded thumbnails', async ({ page, isMobile }) => {
  test.skip(isMobile)
  await page.goto('/#/files/pc')
  await page.mouse.move(0, 0)
  const album = row(page, 'pc-photos').locator('.open-item')
  const image = album.locator('.leaf-front img.leaf-photo.ready')
  await expect(image).toBeVisible()
  const initial = await image.elementHandle()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const values = await album.evaluate((button) => {
    const image = button.querySelector('.leaf-front img')!
    const blur = () => Number(getComputedStyle(image).filter.match(/blur\(([\d.]+)/)?.[1])
    const before = blur()
    button.setAttribute('aria-pressed', 'true')
    image.getBoundingClientRect()
    const animation = image.getAnimations().find((a) => (a as CSSTransition).transitionProperty === 'filter')!
    animation.pause()
    const samples = [100, 410, 660, 950].map((t) => {
      animation.currentTime = t
      return blur()
    })
    button.setAttribute('aria-pressed', 'false')
    return [before, ...samples]
  })
  expect(values[0]).toBeGreaterThan(1)
  expect(values[1]).toBe(values[0])
  expect(values[2]).toBeLessThan(values[1])
  expect(values[3]).toBeLessThan(values[2])
  expect(values[3]).toBeGreaterThan(0)
  expect(values[4]).toBe(0)
  await album.hover()
  await expect(image).toHaveCSS('filter', /blur\(0px\)/)
  await page.mouse.move(0, 0)
  await expect(image).toHaveCSS('filter', /blur\([1-9]/)
  expect(await initial!.evaluate((img) => img.isConnected)).toBe(true)
})

test('Selected folders stay open away from the pointer and collapse when deselected', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/files/pc')
  const folder = (id: string) => row(page, id).locator('.open-item')
  const work = folder('pc-work'),
    photos = folder('pc-photos')
  const edge = (f: Locator) => f.locator('.folder-leaf').first().locator('.leaf-type')
  const photo = photos.locator('img.leaf-photo.ready').first()
  await expect(photo).toHaveCSS('filter', /blur\([1-9]/)
  const check = async (f: Locator, picked: boolean) => {
    await expect(f).toHaveAttribute('aria-pressed', String(picked))
    await expect(edge(f)).toHaveCSS('opacity', picked ? '1' : '0')
    const { lifted, padding } = await f.evaluate((el) => {
      const y = (sel: string) => el.querySelector(sel)!.getBoundingClientRect().top
      const top = y('.leaf-back')
      return { lifted: top < y('.folder-back'), padding: top - el.getBoundingClientRect().top }
    })
    if (f === photos) await expect(photo).toHaveCSS('filter', picked ? /blur\(0px\)/ : /blur\([1-9]/)
    expect(lifted).toBe(picked)
    expect(padding).toBeGreaterThanOrEqual(10)
  }
  if (isMobile) {
    await button(page, '更多').tap()
    await page.getByRole('menuitem', { name: '选择', exact: true }).tap()
    await work.tap()
    await check(work, true)
    await photos.tap()
    await check(work, true)
    await work.tap()
    await check(work, false)
    await check(photos, true)
    await expect(photos.locator('.folder-leaf img.ready')).toHaveCount(3)
    await button(page, '完成').tap()
    await expect(edge(photos)).toHaveCSS('opacity', '0')
    await expect(photo).toHaveCSS('filter', /blur\([1-9]/)
    await button(page, '网格视图').tap()
    await page.setViewportSize({ width: 320, height: 780 })
    await button(page, '更多').tap()
    await page.getByRole('menuitem', { name: '选择', exact: true }).tap()
    await work.tap()
    await check(work, true)
    const gap = await work.evaluate((el) => {
      const mark = el.querySelector('.tick')!.getBoundingClientRect()
      const sheet = el.querySelector('.leaf-back')!.getBoundingClientRect()
      return mark.left - sheet.right
    })
    expect(gap).toBeGreaterThanOrEqual(-0.5)
    return
  }
  await photos.click()
  await page.mouse.move(0, 0)
  await check(photos, true)
  await expect(photos.locator('.folder-leaf img.ready')).toHaveCount(3)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await work.click()
  await page.mouse.move(0, 0)
  const settle = () =>
    page.locator('.files').evaluate(async (el) => {
      el.getBoundingClientRect()
      await Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished))
    })
  await settle()
  await check(work, true)
  await check(photos, false)
  await photos.click({ modifiers: ['Control'] })
  await page.mouse.move(0, 0)
  await settle()
  await check(photos, true)
  await check(work, true)
  await page.locator('.browse-scroll').click({ position: { x: 20, y: 410 } })
  await settle()
  await check(work, false)
  await check(photos, false)
})

test('Shared clips expire individually after one hour and never erase a draft', async ({ page }) => {
  const start = Date.UTC(2026, 11, 30, 2)
  await page.clock.setFixedTime(start)
  await page.goto('/#/clipboard')
  const editor = page.getByLabel('剪贴内容', { exact: true })
  await expect(page.locator('.clip-note')).toContainText('1 小时后自动清除')
  const entries = page.locator('.clip-stack .clip-entry')
  await editor.fill('首条记录')
  await button(page, '发送到剪贴板').click()
  await expect(entries).toHaveCount(1)
  await page.clock.setFixedTime(start + 30 * 60 * 1000)
  await editor.fill('第二条记录')
  await button(page, '发送到剪贴板').click()
  await expect(entries).toHaveCount(2)
  await editor.fill('未发送的内容')
  for (const [ms, total] of [
    [3599999, 2],
    [3600000, 1],
    [5400000, 0],
  ]) {
    await page.clock.setFixedTime(start + ms)
    await button(page, '刷新剪贴板').click()
    await expect(entries).toHaveCount(total)
    if (total === 1) await expect(entries).toContainText('第二条记录')
    await expect(editor).toHaveValue('未发送的内容')
  }
})
