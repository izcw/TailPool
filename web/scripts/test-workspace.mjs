import { expect } from '@playwright/test'
import { btn, press } from './test-rendering.mjs'
import { withLibrary } from './test-library.mjs'
import { readFileSync } from 'node:fs'
import { unzipSync, zipSync } from 'fflate'

async function deviceStates({ desk, page, shot }) {
  const sided = (n) => desk.locator('.side-devices .device-hit').filter({ hasText: n })
  const heading = (p) => p.locator('.content .device-notice h2')
  async function meter(p, cls) {
    const trigger = p.locator('.resource-tile.' + cls + ' .meter-trigger')
    await trigger.click({ timeout: 10000 })
    const visible = p.locator('.meter-popup:popover-open')
    await expect(visible).toBeVisible({ timeout: 3000 })
    const size = await visible.boundingBox()

    expect(size.x).toBeGreaterThan(1)
    expect(size.x + size.width).toBeLessThan(p.viewportSize().width)
    expect(size.y + size.height).toBeLessThan(p.viewportSize().height)
    expect(size.height).toBeGreaterThan(35)
  }
  async function dots(p) {
    await p.waitForFunction(() => document.querySelectorAll('.net-point').length === 2, null, {
      timeout: 6500,
    })
    const dims = await p
      .locator('.net-point')
      .evaluateAll((items) =>
        items.map((i) => [i.getBoundingClientRect().width, i.getBoundingClientRect().height]),
      )
    for (const [w, h] of dims) expect(w).toBe(h)
  }
  await meter(desk, 'memory')
  await dots(desk)
  await shot(desk, 'memory')
  await meter(desk, 'compute')
  await desk.keyboard.press('Escape')
  await expect(desk.locator('.meter-popup:popover-open')).toHaveCount(0)
  await sided('Home NAS').click()
  await expect(heading(desk)).toHaveText('设备离线')
  await expect(sided('Home NAS')).toHaveAttribute('aria-current', 'page')
  await expect(desk.locator('.file-row,.monitor-layout,.toast,.live-spinner')).toHaveCount(0)
  await shot(desk, 'offline')
  await desk.route('**/api/library/nLinux/device', async (r) =>
    r.fulfill({ status: 503, json: { error: '无法连接这台电脑' } }),
  )
  await sided('Linux Server').click()
  await expect(heading(desk)).toHaveText('无法连接共享服务')
  await shot(desk, 'unavailable')
  await desk.unroute('**/api/library/nLinux/device')
  await desk.route('**/api/library/nLinux/device', async (r) =>
    r.fulfill({
      json: { device: { name: 'Linux Server', ip: '100.68.24.32', machine: 'linux' }, shares: [] },
    }),
  )
  await press(desk, '重新连接')
  await expect(heading(desk)).toHaveText('暂无共享文件夹')
  await shot(desk, 'empty')
  await desk.route('**/api/library/nMac/device', async (r) => {
    await new Promise((resolve) => setTimeout(resolve, 7200))
    await r
      .fulfill({ json: { device: { name: 'MacBook Pro', ip: '100.92.16.20', machine: 'mac' }, shares: [] } })
      .catch(() => {})
  })
  await sided('MacBook Pro').click()
  await expect(heading(desk)).toHaveText('正在连接设备…')
  const dotsLabel = heading(desk).locator('.connection-dots')
  await expect(dotsLabel).toHaveCSS('animation-name', 'none')
  await desk.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(dotsLabel).toHaveCSS('animation-name', 'connection-dots')
  const frames = await dotsLabel.evaluate((el) => {
    const motion = el.getAnimations()[0]
    motion.pause()
    const clips = [50, 450, 850].map((t) => {
      motion.currentTime = t
      return getComputedStyle(el).clipPath
    })
    motion.play()
    return new Set(clips).size
  })
  expect(frames).toBe(3)
  await shot(desk, 'connecting')
  await desk.emulateMedia({ reducedMotion: 'reduce' })
  await expect(heading(desk)).toHaveText('无法连接共享服务', { timeout: 8500 })
  await sided('Windows-PC').click()
  await expect(btn(desk, '工作资料')).toBeVisible()
  await page.getByText('Home NAS').click()
  await expect(heading(page)).toHaveText('设备离线')
  await shot(page, 'phone-offline')
  await press(page, '返回')
  await page.route('**/api/availability?target=nLinux', async (r) =>
    r.fulfill({ json: { state: 'empty', port: 8787 } }),
  )
  await page.locator('.device-hit').filter({ hasText: 'Linux Server' }).click()
  await expect(heading(page)).toHaveText('暂无共享文件夹')
  await press(page, '返回')
  await page.locator('.device-hit').filter({ hasText: 'Windows-PC' }).click()
  await press(page, '更多')
  await page.getByRole('menuitem', { name: '资源监控', exact: true }).click()
  await dots(page)
  await meter(page, 'memory')
  expect((await page.locator('.meter-popup:popover-open').boundingBox()).y).toBeLessThan(
    (await page.locator('.monitor-sheet').boundingBox()).y,
  )
  await shot(page, 'phone-memory')
  await meter(page, 'disk')
  await page.locator('.sheet-title h2').click()
  await expect(page.locator('.meter-popup:popover-open')).toHaveCount(0)
  await press(page, '关闭')

  const check = desk.locator('.throughput-trend .net-receive path[stroke]')
  await expect(check).toBeVisible()
  await expect
    .poll(async () => ((await check.getAttribute('d')) || '').split('L').length, { timeout: 12000 })
    .toBeGreaterThan(4)
  await shot(desk, 'network-trend')
}

async function workspace({ desk, shot }) {
  const p = desk
  const noPan = async () => {
    const inner = p.locator('dialog .sheet-inner')
    await expect
      .poll(() => inner.evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]))
      .toEqual([0, 0])
  }
  await btn(p, '工作资料').click({ button: 'right' })
  await p.getByRole('menuitem', { name: '共享设置', exact: true }).click()
  const panel = p.locator('.sharing-sheet[open]')
  await expect(p.locator('.live-drive')).toHaveCSS('filter', /blur\(10px\)/)
  await expect(panel.locator('.share-permission select')).toHaveCount(0)
  const role = panel.getByRole('combobox', { name: /权限 · 工作资料/ })
  await expect(role).toContainText('读写')
  await role.click()
  const popup = panel.locator('[data-glass-popup]:popover-open')
  await expect(popup.getByRole('option')).toHaveText(['只读', '可上传', '读写'])
  await shot(p, 'permission-options')
  await p.keyboard.press('Escape')
  await expect(popup).toHaveCount(0)
  await expect(panel).toBeVisible()
  await press(p, '关闭')
  await expect(p.locator('.live-drive')).toHaveCSS('filter', 'none')
  await press(p, '添加设备')
  await p.locator('.device-picker .pref-line').first().waitFor()
  await noPan()
  expect(
    await p
      .locator('.direct-add')
      .evaluate((e) => e.nextElementSibling.getBoundingClientRect().top - e.getBoundingClientRect().bottom),
  ).toBeGreaterThanOrEqual(27)
  await shot(desk, 'add-device')
  await press(p, '关闭')
  const menu = (name) => p.getByRole('menuitem', { name, exact: true })
  const open = async (name, limited = false) => {
    await btn(p, name).click({ button: 'right' })
    const body = p.locator('.pf-menu-body')
    await body.waitFor()
    expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    if (!limited) expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
  }
  const sheets = (name) => btn(p, name).locator('.folder-leaf')
  for (const [name, total] of [
    ['工作资料', 3],
    ['照片', 3],
    ['电影', 1],
    ['软件', 0],
    ['下载', 3],
  ]) {
    await expect(sheets(name)).toHaveCount(total)
  }
  expect(
    await sheets('工作资料').evaluateAll((entries) => entries.map((e) => e.getAttribute('data-file'))),
  ).toEqual(['项目报告.pdf', '会议纪要.txt', '项目预算.xlsx'])
  expect(
    await sheets('照片').evaluateAll((entries) => entries.map((e) => e.getAttribute('data-file'))),
  ).toEqual(['湖畔清晨.jpg', '海边日落.jpg', '远山.jpg'])
  const photos = sheets('照片').locator('img.leaf-photo.ready')
  await expect(photos).toHaveCount(3, { timeout: 16000 })
  await expect(photos.first()).toHaveCSS('filter', /blur\([1-9]/)
  expect(
    await photos.evaluateAll((images) =>
      images.every(
        (img) =>
          new URL(img.src).searchParams.get('thumb') === '1' &&
          Math.max(img.naturalWidth, img.naturalHeight) <= 256,
      ),
    ),
  ).toBe(true)
  const poster = sheets('电影').locator('img.leaf-poster.ready')
  await expect(poster).toHaveCSS('opacity', '1', { timeout: 16000 })
  await expect(poster).toHaveCSS('filter', /blur\([1-9]/)
  expect(
    await poster.evaluate(
      (img) =>
        new URL(img.src).searchParams.get('thumb') === '1' &&
        Math.max(img.naturalWidth, img.naturalHeight) <= 256,
    ),
  ).toBe(true)
  await shot(desk, 'stack-rest')
  const pictures = []
  const observe = (r) => {
    const url = new URL(r.url())
    if (url.pathname.endsWith('/file')) pictures.push(url.searchParams.get('thumb'))
  }
  p.on('request', observe)
  await p.mouse.move(0, 0)
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  await btn(p, '照片').hover()
  await expect(sheets('照片').locator('img.ready')).toHaveCount(3, { timeout: 16000 })
  await expect(photos.first()).toHaveCSS('filter', /blur\(0px\)/)
  await shot(desk, 'stack-photos')
  await btn(p, '电影').hover()
  await expect(poster).toHaveCSS('filter', /blur\(0px\)/)
  await expect(sheets('电影').locator('video')).toHaveCount(0)
  await shot(desk, 'stack-movie')
  p.off('request', observe)
  expect(pictures).toEqual([])
  await btn(p, '工作资料').hover()
  await shot(desk, 'stack-files')
  await btn(p, '工作资料').click()
  await p.mouse.move(0, 0)
  await expect(btn(p, '工作资料')).toHaveAttribute('aria-pressed', 'true')
  await expect(sheets('工作资料').first().locator('.leaf-type')).toHaveCSS('opacity', '1')
  await shot(desk, 'selected-folder')
  const topPadding = await btn(p, '工作资料').evaluate(
    (el) => el.querySelector('.leaf-back').getBoundingClientRect().top - el.getBoundingClientRect().top,
  )
  expect(topPadding).toBeGreaterThanOrEqual(10)
  await p.locator('.browse-scroll').click({ position: { x: 20, y: 390 } })
  await expect(sheets('工作资料').first().locator('.leaf-type')).toHaveCSS('opacity', '0')
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await open('工作资料')
  await p.keyboard.press('Escape')
  await press(p, '工作资料')
  await open('会议纪要.txt')
  await menu('分享').click()
  await p.getByRole('img', { name: '分享二维码' }).waitFor()
  await noPan()
  await expect(p.locator('dialog .sheet-title button')).toHaveCount(1)
  await shot(desk, 'share-dialog')
  await press(p, '关闭')
  await open('会议纪要.txt')
  await menu('复制').click()
  await press(p, '新建')
  await menu('粘贴').click()
  await btn(p, '会议纪要 (2).txt').waitFor()
  await press(p, '会议纪要 (2).txt')
  await expect(p.locator('.viewer pre')).toContainText('核对各设备的共享权限')
  await press(p, '关闭')
  await expect(sheets('项目')).toHaveCount(0)
  await press(p, '项目')
  await expect(p.locator('.crumbs')).toContainText('项目')
  await press(p, '最近使用')
  await p.locator('.side-devices .device-hit').filter({ hasText: 'Windows-PC' }).click()
  await expect(p.locator('.crumbs')).toContainText('项目')
  await press(p, '新建')
  const chooser = p.waitForEvent('filechooser')
  await menu('上传文件').click()
  await (
    await chooser
  ).setFiles({ name: '新进度.txt', mimeType: 'text/plain', buffer: Buffer.from('sample') })
  await btn(p, '新进度.txt').waitFor()
  await p.locator('.crumbs button').filter({ hasText: '工作资料' }).click()
  await expect(sheets('项目')).toHaveCount(1)
  await expect(sheets('项目')).toHaveAttribute('data-file', '新进度.txt')
  await p.setViewportSize({ width: 1024, height: 240 })
  await open('会议纪要.txt', true)
  const f = p.locator('.pf-menu-frame')
  await f.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const before = await f.boundingBox()
  await p.locator('.pf-menu-body').evaluate((el) => {
    el.scrollTop = 200
    el.scrollLeft = 200
  })
  expect(await f.boundingBox()).toEqual(before)
  await expect(p.locator('.pf-menu-body')).toHaveJSProperty('scrollLeft', 0)
  await expect(p.locator('.pf-menu-body')).not.toHaveJSProperty('scrollTop', 0)
  await p.keyboard.press('Escape')
}

function largePDF() {
  let data = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f \n']
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  const payload = 'BT /F1 28 Tf 56 612 Td (Budget report) Tj ET'
  const blank = 3 * 1024 * 1024
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 540 720] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    font,
    '<< /Length ' + payload.length + ' >>\nstream\n' + payload + '\nendstream',
    '<< /Length ' + blank + ' >>\nstream\n' + ' '.repeat(blank) + '\nendstream',
  ]
  objs.forEach((obj, i) => {
    offsets.push(String(data.length).padStart(10, '0') + ' 00000 n \n')
    data += i + 1 + ' 0 obj\n' + obj + '\nendobj\n'
  })
  const index = data.length
  data +=
    'xref\n0 7\n' + offsets.join('') + 'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + index + '\n%%EOF\n'
  return Buffer.from(data)
}

async function readers({ desk, shot }) {
  await press(desk, '工作资料')
  await btn(desk, '项目预算.xlsx').click()
  await press(desk, '预览栏')
  const pane = desk.locator('.inspection-pane')
  await expect(pane.locator('.read-sheet')).toContainText('场地', { timeout: 12000 })
  await btn(desk, '项目报告.pdf').click()
  await expect(pane.locator('.pdf-page[aria-busy=false] canvas')).toBeVisible({ timeout: 13000 })
  await shot(desk, 'preview-pane')
  await press(desk, '预览栏')
  await press(desk, '项目预算.xlsx')
  await expect(desk.locator('dialog .read-sheet')).toContainText('2400')
  await shot(desk, 'spreadsheet')
  await press(desk, '关闭')
  const files = {
    '预算文件.pdf': largePDF(),
    '归档项目.zip': readFileSync('public/samples/archive.zip'),
    '会议文档.docx': Buffer.from(
      zipSync(
        {
          'word/document.xml': Buffer.from(
            '<document><body><p><pStyle val="Title"/><r><t>会议简报</t></r></p><p><r><t>核对活动安排</t></r></p></body></document>',
          ),
          'word/media/large.bin': new Uint8Array(2800000),
        },
        { level: 0 },
      ),
    ),
    '长文件.txt': Buffer.from(('A'.repeat(79) + '\n').repeat(65536)),
    '格式.json': Buffer.from('{"value":9007199254740999,"message":"sample"}'),
  }
  const payloads = Object.entries(files).map(([name, buffer]) => ({
    name,
    buffer,
    mimeType: 'application/octet-stream',
  }))
  await press(desk, '新建')
  const incoming = desk.waitForEvent('filechooser')
  await desk.getByRole('menuitem', { name: '上传文件' }).click()
  await (await incoming).setFiles(payloads)
  await btn(desk, '格式.json').waitFor()
  const responses = []
  desk.on('response', (r) => {
    const url = new URL(r.url())
    if (url.pathname.endsWith('/file') && url.searchParams.get('path') in files)
      responses.push({
        name: url.searchParams.get('path'),
        status: r.status(),
        length: Number(r.headers()['content-length']),
      })
  })
  for (const [name, selector] of [
    ['预算文件.pdf', '.pdf-page[aria-busy=false] canvas'],
    ['归档项目.zip', '.archive-row'],
    ['会议文档.docx', 'article h1'],
    ['长文件.txt', '.reader-note'],
    ['格式.json', '.read-plain'],
  ]) {
    await press(desk, name)
    const item = desk.locator('dialog ' + selector).first()
    await expect(item).toBeVisible({ timeout: 12000 })
    if (name === '格式.json') {
      await expect(item).toContainText('9007199254740999')
      expect(await item.textContent()).toContain('\n')
    } else {
      const chunks = responses.filter((v) => v.name === name)
      expect(chunks.length, name).toBeGreaterThan(0)
      expect(
        chunks.every((x) => x.status === 206),
        name,
      ).toBe(true)
      expect(
        chunks.reduce((sum, x) => sum + x.length, 0),
        name,
      ).toBeLessThan(files[name].length)
    }
    if (name === '归档项目.zip' || name === '会议文档.docx')
      await shot(desk, name === '归档项目.zip' ? 'zip-contents' : 'docx')
    await press(desk, '关闭')
  }
}
async function deviceOrderAndMedia({ desk, page, shot }) {
  const center = async (hit) => {
    const { x, y, width, height } = await hit.boundingBox()
    return { clientX: x + width / 2, clientY: y + height / 2 }
  }
  const side = desk.locator('.side-devices .device-hit')
  const grid = page.locator('.device-cards .device-hit')
  const titles = (hits) => hits.locator('strong').allTextContents()
  const last = await titles(side)
  const start = await center(side.first())
  const end = await center(side.nth(2))
  await desk.mouse.move(start.clientX, start.clientY)
  await desk.mouse.down()
  await desk.mouse.move(end.clientX, end.clientY, { steps: 7 })
  await expect(desk.locator('.side-devices [data-lifted]')).toHaveCount(1)
  const orderSaved = desk.waitForResponse((r) => new URL(r.url()).pathname === '/api/manage/order')
  await desk.mouse.up()
  expect((await orderSaved).ok()).toBeTruthy()
  const reordered = [last[1], last[2], last[0], last[3]]
  await expect.poll(() => titles(side)).toEqual(reordered)
  await expect(btn(desk, '工作资料')).toBeVisible()
  await expect(side.nth(2)).toHaveAttribute('aria-current', 'page')
  await shot(desk, 'sidebar-order')
  await desk.reload()
  await expect.poll(() => titles(side), { timeout: 40000 }).toEqual(reordered)
  if (!(await btn(desk, '工作资料').isVisible())) await side.nth(2).click()
  await press(desk, '工作资料')
  const mobileOrder = await titles(grid)
  const first = grid.first()
  const touch = {
    pointerType: 'touch',
    pointerId: 6,
    isPrimary: true,
    bubbles: true,
    ...(await center(first)),
  }
  const move = { ...touch, ...(await center(grid.nth(3))) }
  await first.dispatchEvent('pointerdown', touch)
  await expect(page.locator('.device-cards [data-lifted]')).toHaveCount(1)
  await first.dispatchEvent('pointermove', move)
  await first.dispatchEvent('pointerup', move)
  await expect.poll(() => titles(grid)).toEqual([...mobileOrder.slice(1), mobileOrder[0]])
  await page.reload()
  await expect.poll(() => titles(grid), { timeout: 40000 }).toEqual([...mobileOrder.slice(1), mobileOrder[0]])
  await expect.poll(() => titles(side)).toEqual(reordered)
  await shot(page, 'mobile-device-order')

  const project = '帆船模型.blend'
  const live = '湖光.livp'
  const files = {
    [project]: Buffer.from('\x00\x01Unprintable PRIVATE_PAYLOAD'),
    [live]: Buffer.from(
      zipSync({
        'IMG_1200.JPG': readFileSync('public/samples/lake.jpg'),
        'IMG_1200.MOV': readFileSync('public/samples/waves.mp4'),
      }),
    ),
  }
  await press(desk, '新建')
  const incoming = desk.waitForEvent('filechooser')
  await desk.getByRole('menuitem', { name: '上传文件' }).click()
  await (
    await incoming
  ).setFiles(
    Object.entries(files).map(([name, buffer]) => ({ name, buffer, mimeType: 'application/octet-stream' })),
  )
  await btn(desk, live).waitFor()
  await press(desk, project)
  const summary = desk.locator('dialog .read-summary')
  await expect(summary).toContainText('此格式暂不支持预览')
  await expect(desk.locator('dialog[open]')).not.toContainText(/原始数据|PRIVATE_PAYLOAD/)
  await desk.locator('dialog[open] .sheet-title').hover({ position: { x: 12, y: 12 } })
  await shot(desk, 'summary')
  await press(desk, '关闭')
  await press(desk, live)
  await desk.locator('.viewer-tools .live-toggle').waitFor()
  await desk.locator('.picture-stage').hover()
  await shot(desk, 'packaged-cover')
  await desk.mouse.down()
  await desk.locator('.live-layer.ready').first().waitFor()
  await shot(desk, 'packaged-live')
  await desk.mouse.up()
  await desk.keyboard.press('Escape')

  await grid.filter({ hasText: 'Windows-PC' }).tap()
  await press(page, '工作资料')
  const row = btn(page, live)
  await row.scrollIntoViewIfNeeded()
  const pressPoint = { ...touch, ...(await center(row)) }
  await row.dispatchEvent('pointerdown', pressPoint)
  const menu = page.locator('.floating')
  await menu.waitFor()
  await row.dispatchEvent('pointerup', pressPoint)
  await expect(menu.locator('[role=menuitem] > span')).toHaveText([
    '预览',
    '下载',
    '复制',
    '剪切',
    '收藏',
    '分享',
    '传输',
    '重命名',
    '删除',
  ])
  await expect(menu).toHaveAttribute('aria-orientation', 'vertical')
  await shot(page, 'phone-actions')
  await menu.getByRole('menuitem', { name: '预览', exact: true }).tap()
  const toggle = page.locator('dialog .viewer-tools .live-toggle')
  await toggle.waitFor()
  await shot(page, 'phone-cover')
  await toggle.tap()
  await page.locator('.live-layer.ready').first().waitFor({ timeout: 18000 })
  await shot(page, 'phone-live')
  await toggle.tap()
  await expect(page.locator('.live-layer.ready')).toHaveCount(0)
  await btn(page, '关闭').tap()

  await press(desk, '快速剪贴板')
  await desk.getByLabel('剪贴内容', { exact: true }).fill('湖光.livp 已放入工作资料')
  await press(desk, '发送到剪贴板')
  await expect(desk.locator('.clip-entry').first()).toContainText('湖光.livp')
  await desk.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', '请查看调整后的帆船模型')
    document.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  })
  await expect(desk.locator('.clip-current')).toContainText('帆船模型')
  const note = desk.locator('.clip-note')
  await expect(note).toContainText('1 小时后自动清除')
  const top = await desk.locator('.clip-editor').boundingBox()
  const middle = await desk.locator('.clip-compose').boundingBox()
  expect(top.y + top.height).toBeLessThan(middle.y)
  expect((await note.boundingBox()).y - middle.y - middle.height).toBeGreaterThanOrEqual(20)
  await shot(desk, 'clipboard')
}

async function sharedFolders({ desk, page, shot }) {
  const menu = (p, name) => p.getByRole('menuitem', { name, exact: true })
  const captured = new Set()
  const open = async (p, phone) => {
    await press(p, phone ? '更多' : '新建')
    for (const label of ['新建文件', '新建文件夹', '上传文件', '上传实况照片', '添加设备']) {
      await expect(menu(p, label)).toHaveCount(0)
    }
    await expect(menu(p, '新建共享文件夹')).toBeEnabled()
    if (!captured.has(p)) await shot(p, phone ? 'shared-root' : 'shared-desktop')
    captured.add(p)
    await menu(p, '新建共享文件夹').click()
  }
  const dialog = (p) => p.getByRole('dialog', { name: '新建共享文件夹', exact: true })
  await page.locator('.device-cards .device-hit').filter({ hasText: 'Windows-PC' }).tap()
  await open(page, true)
  await expect(dialog(page)).toContainText('选择磁盘')
  await expect(page.locator('.live-drive > .workspace')).toHaveCSS('filter', /blur\(/)
  await expect(btn(dialog(page), '输入路径')).toHaveCount(0)
  await expect(btn(dialog(page), 'C:')).toBeVisible()
  await expect(btn(dialog(page), 'D:')).toBeVisible()
  await shot(page, 'shared-drives')
  const size = () => dialog(page).evaluate((el) => [el.offsetWidth, el.offsetHeight])
  const fixed = await size()
  const centered = await dialog(page).evaluate(
    (el) =>
      Math.abs(el.offsetLeft * 2 + el.offsetWidth - window.innerWidth) < 2 &&
      Math.abs(el.offsetTop * 2 + el.offsetHeight - window.innerHeight) < 2,
  )
  expect(centered).toBeTruthy()
  await btn(dialog(page), 'C:').tap()
  await expect(btn(dialog(page), 'Users')).toBeVisible()
  expect(await size()).toEqual(fixed)
  if (process.env.TP_FOLDER) await page.screenshot({ path: process.env.TP_FOLDER, animations: 'disabled' })
  await btn(dialog(page), 'Users').tap()
  await expect(btn(dialog(page), 'Studio')).toBeVisible()
  await btn(dialog(page), '返回上一级').tap()
  await btn(dialog(page), '返回上一级').tap()
  await btn(dialog(page), '刷新').tap()
  await btn(dialog(page), 'D:').tap()
  await expect(btn(dialog(page), '共享此文件夹')).toHaveCount(0)
  await expect(btn(dialog(page), '工作文档')).toBeVisible()
  await shot(page, 'shared-storage')
  const many = /\/api\/share-folder\?storage=.*&path=.+/
  await page.route(many, async (route) => {
    const response = await route.fetch()
    const listing = await response.json()
    const folders = Array.from({ length: 80 }, (_, i) => '长列表 ' + (i + 1))
    await route.fulfill({ response, json: { ...listing, folders } })
  })
  await btn(dialog(page), '工作文档').tap()
  await expect(dialog(page)).toContainText('只读')
  await expect(btn(dialog(page), '长列表 80')).toHaveCount(1)
  await page.unroute(many)
  await expect(btn(dialog(page), '共享此文件夹')).toBeInViewport({ ratio: 0.95 })
  const list = dialog(page).locator('.storage-children')
  expect(
    await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth),
  ).toBe(true)
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(btn(dialog(page), '长列表 80')).toBeInViewport({ ratio: 0.95 })
  await expect(btn(dialog(page), '新建文件夹')).toBeInViewport({ ratio: 0.95 })
  await btn(dialog(page), '新建文件夹').tap()
  const field = dialog(page).getByRole('textbox', { name: '文件夹名称' })
  await field.fill('手机文稿')
  expect(await size()).toEqual(fixed)
  await expect(dialog(page)).toContainText('读写')
  await expect(dialog(page)).toContainText('D:\\工作文档')
  await shot(page, 'shared-create')
  await btn(dialog(page), '新建并共享').tap()
  await expect(btn(page, '手机文稿')).toBeVisible({ timeout: 12000 })
  await btn(page, '手机文稿').tap()
  await press(page, '更多')
  await expect(menu(page, '新建共享文件夹')).toHaveCount(0)
  await expect(menu(page, '上传文件')).toBeEnabled()
  await menu(page, '新建文件夹').tap()
  await page.getByLabel('名称', { exact: true }).fill('已写入')
  await btn(page, '保存').tap()
  await expect(btn(page, '已写入')).toBeVisible()
  await press(page, '返回')
  await open(page, true)
  await btn(dialog(page), 'D:').tap()
  await btn(dialog(page), '归档').tap()
  await shot(page, 'shared-existing')
  await btn(dialog(page), '共享此文件夹').tap()
  await expect(btn(page, '归档')).toBeVisible()
  await btn(page, '归档').tap()
  await press(page, '更多')
  await expect(menu(page, '上传文件')).toHaveCount(0)
  await expect(menu(page, '新建文件夹')).toHaveCount(0)
  await press(desk, '刷新')
  await expect(btn(desk, '手机文稿')).toBeVisible({ timeout: 12000 })
  await expect(btn(desk, '归档')).toBeVisible()
  await open(desk, false)
  await expect(btn(desk, '在本机选择文件夹')).toHaveCount(0)
  await expect(dialog(desk)).toContainText('手机收件箱')
  await press(desk, '共享此文件夹')
  await expect(btn(desk, '手机收件箱')).toBeVisible()
  console.log('PASS shared root, disk selection, new writable and existing read-only folders on both devices')
}

async function mobileSelection({ page, desk, shot }) {
  const menu = (label) => page.getByRole('menuitem', { name: label, exact: true })
  const button = (name) => btn(page, name)
  const tap = (name) => button(name).tap()
  const more = () => tap('更多')
  const refresh = async (label, path, base = page) => {
    const b = btn(base, label)
    const reply = page.waitForResponse((r) => path.test(r.url()) && r.ok(), { timeout: 18000 })
    await b.tap()
    await expect(b).toHaveAttribute('aria-busy', 'true')
    await reply
    await expect(b).toHaveAttribute('aria-busy', 'false', { timeout: 14000 })
  }
  const people = page.locator('.device-cards .device-hit')
  const order = await people.allTextContents()
  await refresh('刷新设备', /devices\?.*refresh=1/)
  expect(await people.allTextContents()).toEqual(order)
  await shot(page, 'device-refresh')
  await tap('添加设备')
  const modal = page.getByRole('dialog', { name: '添加设备', exact: true })
  await refresh('刷新设备', /devices\?.*refresh=1/, modal)
  await shot(page, 'add-device-refresh')
  await btn(modal, '关闭').tap()
  await people.filter({ hasText: 'Windows-PC' }).tap()
  const begin = async () => {
    await more()
    await expect(menu('选择')).toBeEnabled()
    await expect(menu('上传实况照片')).toHaveCount(0)
    await menu('选择').tap()
    await expect(page.locator('.select-title h1')).toHaveText('已选 0 项')
    await expect(page.locator('.mobile-tabs')).toHaveCount(0)
    await expect(button('删除')).toBeDisabled()
  }
  const count = async (n) => {
    await expect(page.locator('.select-title h1')).toHaveText('已选 ' + n + ' 项')
    await expect(page.locator('.files .tick.checked')).toHaveCount(n)
    await expect(page.locator('.popover,dialog[open]')).toHaveCount(0)
  }
  await tap('电影')
  await begin()
  await tap('全选')
  await expect(button('剪切')).toBeDisabled()
  await expect(button('删除')).toBeDisabled()
  await expect(button('下载')).toBeEnabled()
  await shot(page, 'batch-readonly')
  await tap('完成')
  await tap('返回')
  await tap('工作资料')
  const file = '会议纪要.txt',
    other = '项目预算.xlsx'
  await button(file).waitFor()
  await begin()
  await tap('全选')
  await count(4)
  const rows = await page
    .locator('.list .picked .slide-contents')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
  expect(rows).toHaveLength(4)
  for (let i = 1; i < rows.length; i++) expect(rows[i].top - rows[i - 1].bottom).toBeGreaterThanOrEqual(5)
  await shot(page, 'batch-spaced')
  await expect(button('传输')).toBeEnabled()
  await tap('取消全选')
  await count(0)
  const pointer = {
    pointerType: 'touch',
    isPrimary: true,
    pointerId: 112,
    clientX: 135,
    clientY: 158,
    bubbles: true,
  }
  await button(file).dispatchEvent('pointerdown', pointer)
  await count(1)
  await button(file).dispatchEvent('pointerup', pointer)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await tap(other)
  await count(2)
  await expect(button('复制')).toBeEnabled()
  await expect(button('传输')).toBeEnabled()
  await shot(page, 'batch-list')
  await tap('删除')
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog')).first()).toBeVisible()
  await tap('取消')
  await count(2)
  await tap('完成')
  await tap('网格视图')
  await begin()
  await tap(file)
  await tap(other)
  await count(2)
  await shot(page, 'batch-grid')
  await page.setViewportSize({ width: 320, height: 680 })
  await expect.poll(() => page.evaluate(() => innerWidth), { timeout: 12000 }).toBe(320)
  const dims = await page.locator('.mobile-batch button').evaluateAll((els) =>
    els.map((e) => {
      const b = e.getBoundingClientRect()
      return [b.left, b.right, b.height]
    }),
  )
  expect(dims.length).toBe(6)
  for (const [l, r, h] of dims) {
    expect(l).toBeGreaterThan(0)
    expect(r).toBeLessThan(320)
    expect(h).toBeGreaterThanOrEqual(40)
  }
  await shot(page, 'batch-small')
  await page.setViewportSize({ width: 402, height: 874 })
  await tap('剪切')
  await expect(page.locator('.file-row.is-cut')).toHaveCount(2)
  await tap('项目')
  await more()
  await menu('粘贴').tap()
  await button(file).waitFor()
  await button(other).waitFor()
  await shot(page, 'batch-moved')
  await press(desk, '工作资料')
  await press(desk, '项目')
  await expect(btn(desk, file)).toBeVisible()
  await expect(btn(desk, other)).toBeVisible()
  await begin()
  await tap('全选')
  await count(2)
  const download = page.waitForEvent('download')
  await tap('下载')
  const bundle = unzipSync(readFileSync(await (await download).path()))
  expect(Object.keys(bundle).sort()).toEqual([file, other].sort())
  await tap('传输记录')
  await refresh('刷新传输状态', /transfer-states/)
  await expect(page.locator('.transfer-present')).toHaveCount(2)
  await shot(page, 'history-refresh')
  await tap('清除记录')
  await tap('取消')
  await expect(page.locator('.transfer-present')).toHaveCount(2)
  await tap('清除记录')
  await tap('清除')
  await expect(page.getByText('暂无传输记录')).toBeVisible()
  await expect(button('刷新传输状态')).toBeVisible()
  await tap('设备')
  await expect(button(file)).toBeVisible()
  console.log(
    'PASS phone device refresh, add sheet, read-only, list/grid, batch cut, ZIP, history refresh and clear',
  )
}

async function mobileLiveUpload({ desk, page, shot }) {
  const tab = (name) => page.getByRole('tab', { name, exact: true })
  const menu = (name) => page.getByRole('menuitem', { name, exact: true })
  const photo = readFileSync('public/samples/lake.jpg')
  const movie = readFileSync('public/samples/waves.mp4')
  const shortVideo = { name: 'IMG_2047.MOV', buffer: movie, mimeType: 'video/quicktime' }
  await page.locator('.device-cards .device-hit').filter({ hasText: 'Windows-PC' }).tap()
  await press(page, '工作资料')
  await press(page, '项目')
  const header = page.locator('.mobile-title h1')
  await expect(header).toHaveText('项目')
  const folder = page.url()
  await tab('我的收藏').tap()
  await tab('设置').tap()
  await expect(header).toHaveCSS('font-size', '16px')
  await expect(page.locator('.preferences h3').first()).toHaveCSS('font-size', '13px')
  await expect(page.locator('.preferences .pref-line strong').first()).toHaveCSS('font-size', '14px')
  await expect(page.locator('.preferences .pref-line small').first()).toHaveCSS('font-size', '12px')
  await expect(page.locator('.preferences [role=combobox]').first()).toHaveCSS('font-size', '13px')
  expect((await btn(page, '下载路径').boundingBox()).height).toBeGreaterThanOrEqual(60)
  await shot(page, 'settings')
  await tab('快速剪贴板').tap()
  await tab('设备').tap()
  await expect(page).toHaveURL(folder)
  await expect(header).toHaveText('项目')
  await page.evaluate(() => {
    location.hash = '/recent'
  })
  await expect(header).toHaveText('最近使用')
  await tab('设备').tap()
  await expect(page).toHaveURL(folder)
  await expect(header).toHaveText('项目')
  console.log('PASS saved nested directory and phone settings')

  const play = btn(page, '播放实况')
  const requests = []
  page.on('request', (request) => requests.push(new URL(request.url())))
  const openings = (name) =>
    requests.filter(
      (u) =>
        u.pathname.endsWith('/file') &&
        u.searchParams.get('path')?.endsWith('/' + name) &&
        !u.searchParams.has('thumb') &&
        !u.searchParams.has('download'),
    )
  const ordinaryUpload = async (files) => {
    await expect(tab('回收站')).toBeVisible()
    await press(page, '更多')
    await expect(menu('上传实况照片')).toHaveCount(0)
    await expect(page.getByRole('menuitem')).toHaveText([
      '选择',
      '上传文件',
      '上传整个文件夹',
      '新建文件',
      '新建文件夹',
      '排序方式',
    ])
    if (!requests.some((u) => u.pathname.includes('upload'))) await shot(page, 'create-actions')
    const pick = page.waitForEvent('filechooser')
    await menu('上传文件').tap()
    await (await pick).setFiles(files)
  }
  await ordinaryUpload([{ name: 'IMG_2047.JPG', buffer: photo, mimeType: 'image/jpeg' }, shortVideo])
  await btn(page, 'IMG_2047.livp').waitFor()
  expect(requests.filter((u) => u.pathname.endsWith('/upload-live'))).toHaveLength(1)
  await shot(page, 'restored-folder')
  await press(page, 'IMG_2047.livp')
  await play.waitFor()
  const stage = page.locator('.picture-stage')
  const pressPoint = {
    isPrimary: true,
    pointerId: 3,
    pointerType: 'touch',
    clientX: 190,
    clientY: 279,
    button: 0,
    bubbles: true,
  }
  await stage.dispatchEvent('pointerdown', pressPoint)
  await page.waitForTimeout(670)
  expect(
    await stage.evaluate(
      (el) => !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    ),
  ).toBe(true)
  await expect(page.locator('.live-layer.ready')).toHaveCount(0)
  await expect(page.locator('img.picture-full.ready')).toHaveCSS('pointer-events', 'none')
  await stage.dispatchEvent('pointerup', pressPoint)
  await expect(play).toBeVisible()
  console.log('PASS touch hold does not start playback or open the system callout')
  async function singleRow() {
    const boxes = await page.locator('.viewer-tools > [role=toolbar]').evaluateAll((els) =>
      els.map((el) => {
        const b = el.getBoundingClientRect()
        return [b.x, b.y, b.width, b.height]
      }),
    )
    expect(boxes).toHaveLength(3)
    const y = boxes.map(([, top, , height]) => top + height / 2)
    expect(Math.max(...y) - Math.min(...y)).toBeLessThan(1)
    expect(boxes[0][0]).toBeGreaterThanOrEqual(10)
    expect(boxes[2][0] + boxes[2][2]).toBeLessThanOrEqual(page.viewportSize().width - 10)
    return boxes
  }
  await shot(page, 'live')
  const initial = await singleRow()
  await play.tap()
  await page.locator('video.live-layer.ready').waitFor()
  expect(await singleRow()).toEqual(initial)
  await shot(page, 'playing')
  await btn(page, '停止实况').tap()
  await page.setViewportSize({ width: 320, height: 660 })
  await expect.poll(() => page.locator('.picture-stage').evaluate((el) => el.clientWidth)).toBe(320)
  await singleRow()
  await shot(page, 'small')
  await page.setViewportSize({ width: 402, height: 874 })
  await btn(page, '关闭').tap()
  await tab('传输记录').tap()
  await tab('设备').tap()
  await expect(page).toHaveURL(folder)
  await btn(page, 'IMG_2047.livp').waitFor()
  await press(page, 'IMG_2047.livp')
  await play.waitFor()
  await expect(page.locator('img.picture-full.ready')).toBeVisible()
  expect(openings('IMG_2047.livp')).toHaveLength(1)
  await press(page, '关闭')
  await press(desk, '工作资料')
  await press(desk, '项目')
  await press(desk, 'IMG_2047.livp')
  await btn(desk, '播放实况').waitFor()
  const download = desk.waitForEvent('download')
  await press(desk, '下载')
  const result = await download
  expect(result.suggestedFilename()).toBe('IMG_2047.livp')
  const zip = unzipSync(readFileSync(await result.path()))
  expect(Buffer.from(zip['IMG.jpg']).equals(photo)).toBe(true)
  expect(Buffer.from(zip['IMG.mov']).equals(movie)).toBe(true)
  await desk.keyboard.press('Escape')
  console.log('PASS phone upload, paired media, one row, original bytes on desktop')

  const existing = 'IMG_2075.jpg'
  const packed = Buffer.from(zipSync({ 'IMG.jpg': photo, 'IMG.mov': movie }))
  await ordinaryUpload([
    { name: existing, mimeType: 'image/jpeg', buffer: photo },
    { name: '原装实况.livp', mimeType: 'application/octet-stream', buffer: packed },
  ])
  await press(page, existing)
  await expect(page.locator('img.picture-full.ready')).toBeVisible()
  await expect(play).toHaveCount(0)
  await press(page, '关闭')
  await press(page, existing)
  await expect(page.locator('img.picture-full.ready')).toBeVisible()
  await expect(page.locator('img.picture-full.ready')).toHaveAttribute('src', /^blob:/)
  await press(page, '关闭')
  expect(openings(existing)).toHaveLength(1)
  console.log('PASS JPG and Live Photo cover each fetched only once over two openings')
  await press(page, '原装实况.livp')
  await play.tap()
  await page.locator('video.live-layer.ready').waitFor()
  await shot(page, 'live-from-files')
  await press(page, '关闭')
  // A camera-style, single moving JPEG goes through the exact same ordinary file chooser.
  await ordinaryUpload([
    { name: '手机实况.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([photo, movie]) },
  ])
  await press(page, '手机实况.jpg')
  await play.tap()
  await page.locator('video.live-layer.ready').waitFor()
  await shot(page, 'ordinary-live')
  await press(page, '关闭')
  await tab('设备').tap()
  await expect(page.locator('.device-cards .device-hit').first()).toBeVisible()
  console.log('PASS one ordinary file input for single Live Photos and stills')
}

async function folderGestures({ page, desk, shot }) {
  const folder = '工作资料'
  const center = async (el, offset = 0.5) => {
    const b = await el.boundingBox()
    return { x: b.x + b.width * offset, y: b.y + b.height * 0.5 }
  }
  const net = []
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.pathname === '/api/file' && u.searchParams.get('path')?.endsWith('.mp4'))
      net.push(u.searchParams.get('thumb'))
  })
  await page.locator('.device-cards .device-hit').filter({ hasText: 'Windows-PC' }).tap()
  const video = btn(page, '电影').locator('.leaf-poster.ready')
  await expect(video).toHaveCSS('opacity', '1', { timeout: 26000 })
  await expect(video).toHaveCSS('filter', /blur\([1-9]/)
  expect(net).toEqual(['1'])
  await shot(page, 'mobile-video')
  await shot(desk, 'desktop-video')
  await press(page, '网格视图')
  await expect(video).toHaveCSS('opacity', '1', { timeout: 16000 })
  await shot(page, 'grid-video')
  await press(page, folder)
  await press(desk, folder)
  const start = btn(page, '会议纪要.txt')
  const target = btn(page, '项目')
  await start.waitFor()
  await shot(page, 'mobile-header')
  const pt = await center(start, 0.38)
  const to = await center(target, 0.58)
  const send = (type, point) =>
    start.dispatchEvent('pointer' + type, {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 17,
      bubbles: true,
      cancelable: true,
      clientX: point.x,
      clientY: point.y,
    })
  await send('down', pt)
  await page.locator('.floating').waitFor()
  await shot(page, 'hold-menu')
  await send('move', { x: pt.x - 7, y: pt.y + 4 })
  await expect(page.locator('.floating')).toBeVisible()
  await send('move', { x: (pt.x + to.x) / 2, y: (pt.y + to.y) / 2 })
  await expect(page.locator('.moving-file')).toHaveCount(1)
  await expect(page.locator('.floating')).toHaveCount(0)
  await shot(page, 'mobile-hold')
  await send('move', to)
  await expect(page.locator('.drop-target')).toHaveCount(1)
  await shot(page, 'mobile-drop')
  const posted = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/move')
  await send('up', to)
  expect((await posted).ok()).toBe(true)
  await expect(start).toHaveCount(0)
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await press(page, '项目')
  await expect(start).toBeVisible()
  await press(desk, '刷新')
  await expect(btn(desk, '会议纪要.txt')).toHaveCount(0)
  console.log('PASS server move via WebKit long-press, refresh on desktop, no video body request')
  const file = btn(desk, '项目预算.xlsx')
  const dest = btn(desk, '项目')
  const mouse = await center(file, 0.18),
    goal = await center(dest, 0.52)
  await desk.mouse.move(mouse.x, mouse.y)
  await desk.mouse.down()
  await desk.mouse.move((mouse.x + goal.x) / 2, (mouse.y + goal.y) / 2, { steps: 5 })
  await shot(desk, 'desktop-hold')
  await desk.mouse.move(goal.x, goal.y, { steps: 6 })
  await expect(desk.locator('.drop-target')).toHaveCount(1)
  await shot(desk, 'desktop-drop')
  await desk.mouse.up()
  await expect(file).toHaveCount(0)
  await press(page, '刷新')
  await expect(btn(page, '项目预算.xlsx')).toBeVisible()
  console.log('PASS server desktop drag, refresh on WebKit')
}

async function cutAndPaste({ page, desk, shot }) {
  const name = '会议纪要.txt'
  const menu = (p, label) => p.getByRole('menuitem', { name: label, exact: true })
  const mobileItem = btn(page, name)
  const desktopItem = btn(desk, name)
  const mutations = []
  for (const p of [page, desk])
    p.on('request', (r) => {
      const path = new URL(r.url()).pathname
      if (r.method() === 'POST' && /\/(move|move-between|copy|trash)$/.test(path))
        mutations.push(path.split('/').at(-1))
    })
  await page.locator('.device-cards .device-hit').filter({ hasText: 'Windows-PC' }).tap()
  await press(page, '工作资料')
  await press(desk, '工作资料')
  await desktopItem.click()
  await desk.keyboard.press('Control+x')
  await expect(desk.locator('.is-cut .slide-contents')).toHaveCSS('opacity', '0.48')
  await shot(desk, 'desktop-cut')
  await desk.keyboard.press('Escape')
  await expect(desk.locator('.is-cut')).toHaveCount(0)
  await mobileItem.scrollIntoViewIfNeeded()
  const b = await mobileItem.boundingBox()
  const point = {
    pointerType: 'touch',
    isPrimary: true,
    pointerId: 19,
    bubbles: true,
    cancelable: true,
    clientX: b.x + b.width * 0.5,
    clientY: b.y + b.height * 0.5,
  }
  await mobileItem.dispatchEvent('pointerdown', point)
  await expect(menu(page, '剪切')).toBeVisible()
  await mobileItem.dispatchEvent('pointerup', point)
  await shot(page, 'cut-menu')
  await menu(page, '剪切').tap()
  await expect(page.locator('.is-cut .slide-contents')).toHaveCSS('filter', 'grayscale(1)')
  await expect(mobileItem).toBeVisible()
  await shot(page, 'mobile-cut')
  await press(page, '项目')
  await press(page, '更多')
  await expect(menu(page, '粘贴')).toBeVisible()
  await expect(menu(page, '取消剪切')).toBeVisible()
  await shot(page, 'mobile-paste')
  expect(mutations).toEqual([])
  await menu(page, '粘贴').tap()
  await expect(mobileItem).toBeVisible()
  await expect(page.locator('.is-cut')).toHaveCount(0)
  await shot(page, 'mobile-moved')
  await press(desk, '刷新')
  await expect(desktopItem).toHaveCount(0)
  await press(desk, '项目')
  await desktopItem.click()
  await desk.keyboard.press('Control+x')
  await press(desk, '返回')
  await expect(btn(desk, '项目')).toBeVisible()
  await desk.keyboard.press('Control+v')
  await expect(desktopItem).toBeVisible()
  await desktopItem.click({ button: 'right' })
  await menu(desk, '剪切').click()
  await press(desk, '返回')
  await press(desk, '照片')
  await press(desk, '新建')
  await expect(menu(desk, '粘贴')).toBeVisible()
  await shot(desk, 'desktop-paste')
  await menu(desk, '粘贴').click()
  await expect(desktopItem).toBeVisible()
  await expect(desk.locator('.is-cut')).toHaveCount(0)
  await shot(desk, 'desktop-moved')
  await press(page, '返回')
  await expect(btn(page, '项目')).toBeVisible()
  await expect(mobileItem).toHaveCount(0)
  await press(page, '返回')
  await press(page, '照片')
  await press(page, name)
  await expect(page.locator('.viewer pre')).toContainText('核对各设备的共享权限')
  expect(mutations).toEqual(['move', 'move', 'move-between'])
  console.log('PASS Cut is deferred, canceled with Esc, and pasted once across folders and writable shares')
}

for (const check of [
  deviceStates,
  workspace,
  readers,
  deviceOrderAndMedia,
  sharedFolders,
  mobileSelection,
  mobileLiveUpload,
  folderGestures,
  cutAndPaste,
]) {
  if (
    process.env.TAILPOOL_WORKSPACE_ONLY &&
    !process.env.TAILPOOL_WORKSPACE_ONLY.split(',').includes(check.name)
  )
    continue
  await withLibrary(check)
  console.log('PASS ' + check.name)
}
