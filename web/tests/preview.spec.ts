import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { zipSync } from 'fflate'
import * as XLSX from '@e965/xlsx'
import { press, rendering } from '../scripts/test-rendering.mjs'

const zip = (data: Record<string, string | Buffer>) =>
  Buffer.from(
    zipSync(Object.fromEntries(Object.entries(data).map(([path, value]) => [path, Buffer.from(value)]))),
  )
const html =
  '<h1>阅读样张</h1><script>window.pfUnexpected=true</script><link rel="stylesheet" href="https://preview.invalid/site.css"><p>文件内容</p><img src="https://preview.invalid/pixel.png">'
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 70 50" onload="window.pfUnexpected=true"><style>.field{fill:#2eb97f;stroke:url(https://preview.invalid/stroke)}</style><rect class="field" width="70" height="50" style="stroke:rgb(40,10,4);mask:url(https://preview.invalid/filter)"/><image href="https://preview.invalid/photo"/><script>window.pfUnexpected=true</script></svg>'
const jpeg = readFileSync('public/samples/lake.jpg')
const ui = (p: Page) => p.locator('dialog.quick-look')
const upload = async (p: Page, data: Record<string, string | Buffer>) =>
  p.locator('input[type=file]').setInputFiles(
    Object.entries(data).map(([name, value]) => ({
      name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(value),
    })),
  )
async function close(p: Page) {
  const dialog = ui(p)
  await expect(dialog.locator('.viewer')).toBeVisible()
  const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  await press(p, '关闭')
  await expect(dialog).toHaveCount(0)
}
test.beforeEach(async ({ page }) => {
  await rendering(page)
  await page.goto('/#/files/pc-work')
  await expect(page.locator('[data-row="pc-notes"]')).toBeVisible()
})

test('Spreadsheet preview keeps quoted CSV fields and switches worksheets in XLS, XLSX and ODS', async ({
  page,
}) => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['项目', '索引'],
      ['现场摄影', '00123'],
    ]),
    '筹备',
  )
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['差旅费', 122.25]]), '费用')
  const csv = '名称,说明,原值\r\n"甲,乙","说明\n换行","00001"\r\n保留,正常,=3+5'
  const formats = ['xlsx', 'xls', 'ods'] as const
  const data: Record<string, string | Buffer> = { '会议.csv': csv }
  for (const bookType of formats) data['预算.' + bookType] = XLSX.write(wb, { type: 'buffer', bookType })
  await upload(page, data)
  const view = ui(page)
  for (const bookType of formats) {
    await press(page, '预算.' + bookType)
    await expect(view.locator('.read-sheet')).toContainText('现场摄影', { timeout: 13000 })
    await expect(view.locator('td')).toContainText(['00123'])
    await view.getByRole('button', { name: '下一页' }).click()
    await expect(view.locator('.read-sheet')).toContainText('122.25')
    await expect(view.getByRole('combobox')).toHaveValue('1')
    await view.getByRole('combobox').selectOption('0')
    await expect(view.locator('.read-sheet')).toContainText('现场摄影')
    await close(page)
  }
  await press(page, '会议.csv')
  await expect(view.locator('td')).toHaveText([
    '名称',
    '说明',
    '原值',
    '甲,乙',
    '说明\n换行',
    '00001',
    '保留',
    '正常',
    '=3+5',
  ])
  await press(page, '查看源码')
  await expect(view.locator('pre')).toHaveText(csv)
  await press(page, '编辑')
  await expect(view.getByRole('textbox')).toHaveValue(csv.replaceAll('\r\n', '\n'))
  await close(page)
})

test('Office document, slides, HTML, SVG and EPUB previews are inert and page through internal content', async ({
  page,
}) => {
  const seen: string[] = []
  await page.route('https://preview.invalid/**', (r) => {
    seen.push(r.request().url())
    return r.abort()
  })
  const slide = (value: string) =>
    '<p:sld xmlns:p="ppt" xmlns:a="drawing"><a:p><a:r><a:t>' + value + '</a:t></a:r></a:p></p:sld>'
  await upload(page, {
    '阅读.html': html,
    '绘图.svg': svg,
    '周报.docx': zip({
      'word/document.xml':
        '<w:document xmlns:w="word" xmlns:r="rels"><w:body><w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>项目周报</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>交付日期</w:t></w:r></w:p></w:tc></w:tr></w:tbl><blip r:embed="pic"/><blip r:embed="remote"/></w:body></w:document>',
      'word/_rels/document.xml.rels':
        '<Relationships><Relationship Id="pic" Target="media/lake.jpg"/><Relationship Id="remote" Target="https://preview.invalid/doc.jpg" TargetMode="External"/></Relationships>',
      'word/media/lake.jpg': jpeg,
    }),
    '计划.pptx': zip({
      'ppt/presentation.xml': '<pres/>',
      'ppt/slides/slide10.xml': slide('结束'),
      'ppt/slides/slide1.xml': slide('开始'),
    }),
    '手册.epub': zip({
      'META-INF/container.xml': '<rootfiles><rootfile full-path="book/book.opf"/></rootfiles>',
      'book/book.opf':
        '<package><title>手册</title><manifest><item id="c1" href="one.xhtml"/><item id="c2" href="two.xhtml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
      'book/one.xhtml': html,
      'book/two.xhtml': '<h2>第二章</h2><img src="../img/lake.jpg">',
      'img/lake.jpg': jpeg,
    }),
  })
  const view = ui(page)
  const image = view.locator('img.read-picture')
  for (const name of ['阅读.html', '绘图.svg', '周报.docx', '计划.pptx', '手册.epub']) {
    await press(page, name)
    if (name === '阅读.html' || name === '手册.epub') {
      await expect(view.locator('article')).toContainText('阅读样张')
      await expect(view.locator('article')).not.toContainText('pfUnexpected')
      if (name.endsWith('.html')) {
        await press(page, '查看源码')
        await expect(view.locator('pre')).toContainText('pfUnexpected')
      } else {
        await view.getByRole('button', { name: '下一页' }).click()
        await expect(view.locator('article')).toContainText('第二章')
      }
    }
    if (name.endsWith('docx')) {
      await expect(view.locator('article h1')).toHaveText('项目周报')
      await expect(view.locator('td')).toHaveText('交付日期')
    }
    if (name.endsWith('pptx')) {
      await expect(view.locator('article')).toContainText('开始')
      await view.getByRole('button', { name: '下一页' }).click()
      await expect(view.locator('article')).toContainText('结束')
    }
    if (name.endsWith('.svg')) {
      const drawing = await image.evaluate(async (i: HTMLImageElement) => (await fetch(i.src)).text())
      expect(drawing).toContain('fill="#2eb97f"')
      expect(drawing).toContain('stroke="rgb(40,10,4)"')
      expect(drawing).not.toMatch(/preview\.invalid|pfUnexpected|<style|style=/)
    }
    if (/docx|svg|epub/.test(name)) {
      await expect(image).toHaveCount(1)
      await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    }
    await close(page)
  }
  expect(seen).toEqual([])
  expect(await page.evaluate(() => Object.hasOwn(window, 'pfUnexpected'))).toBe(false)
})

function tarSample() {
  const bytes = Buffer.alloc(2048)
  bytes.write('folder/sample.txt', 0)
  bytes.write('0000644\0', 100)
  bytes.write('0000000\0', 108)
  bytes.write('0000000\0', 116)
  bytes.write('00000000005\0', 124)
  bytes.write('00000000000\0', 136)
  bytes.write('        0', 148)
  bytes.write('ustar\0' + '00', 257)
  bytes.write(
    bytes
      .subarray(0, 512)
      .reduce((a, b) => a + b, 0)
      .toString(8)
      .padStart(6, '0') + '\0 ',
    148,
  )
  bytes.write('Hello', 512)
  return bytes
}

test('Archive previews and file summaries list files without extraction, support search, and explain damaged or unfamiliar data', async ({
  page,
}) => {
  const data = Buffer.alloc(3000)
  data.write('SQLite format 3\0')
  data.writeUInt16BE(4096, 16)
  data.writeUInt32BE(12, 28)
  await upload(page, {
    '简单.tar': tarSample(),
    '归档.zip': zip({
      '旅行/项目.txt': '1',
      'A/会议.md': '# 会议纪要',
      'B/节目.csv': '3',
      'C/文件.txt': '4',
      'E/图片.jpg': jpeg,
    }),
    '图稿.ai': readFileSync('public/samples/report.pdf'),
    '编号.labels': 'BM12345 货架编号',
    '损坏.zip': Buffer.from('PK\x03\x04abc'),
    '账本.db': data,
    '笔记.any': '陌生扩展名的正文',
    '相册.cbz': zip({ '2.jpg': jpeg, '1.jpg': jpeg }),
  })
  const dialog = ui(page)
  await press(page, '归档.zip')
  await expect(dialog.locator('.archive-row')).toHaveCount(5)
  await dialog.getByLabel('搜索压缩包').fill('会议')
  await expect(dialog.locator('.archive-row')).toHaveCount(1)
  await expect(dialog.locator('.archive-row')).toContainText('A/会议.md')
  await press(page, '预览 A/会议.md')
  await expect(dialog.locator('.read-plain')).toContainText('会议纪要')
  await press(page, '返回压缩包')
  await expect(dialog.getByLabel('搜索压缩包')).toHaveValue('会议')
  await dialog.getByLabel('搜索压缩包').fill('')
  await press(page, '预览 E/图片.jpg')
  await expect
    .poll(() => dialog.locator('img.read-picture').evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(500)
  await press(page, '返回压缩包')
  await close(page)
  await press(page, '图稿.ai')
  await expect(dialog.locator('.pdf-page[aria-busy=false] canvas')).toBeVisible({ timeout: 16000 })
  await close(page)
  await press(page, '编号.labels')
  await expect(dialog.locator('.read-plain')).toHaveText('BM12345 货架编号')
  await close(page)
  await press(page, '损坏.zip')
  await expect(dialog.locator('.read-summary')).toContainText('无法解码')
  await close(page)
  await press(page, '账本.db')
  await expect(dialog.locator('.read-summary')).toContainText('SQLite 3')
  await expect(dialog.locator('dl')).toContainText('4096 B')
  await close(page)
  await press(page, '笔记.any')
  await expect(dialog.locator('.read-plain')).toHaveText('陌生扩展名的正文')
  await close(page)
  await press(page, '相册.cbz')
  await expect(dialog.locator('.page-picker')).toContainText('1.jpg')
  await dialog.getByRole('button', { name: '下一页' }).click()
  await expect(dialog.locator('.page-picker>span')).toHaveText('2.jpg')
  await close(page)
  await press(page, '简单.tar')
  await expect(dialog.locator('.archive-row')).toContainText('folder/sample.txt', { timeout: 11500 })
  await close(page)
})

test('Unsupported files show no raw bytes in the viewer, inspector or a ZIP entry', async ({
  page,
  isMobile,
}) => {
  const opaque = Buffer.from('\0\x01DO-NOT-DISPLAY\0\x02')
  await upload(page, {
    '工程.blend': 'BLENDER-v402DO-NOT-DISPLAY',
    '图纸.blend': opaque,
    '存档.xyz': opaque,
    '压缩文件.zip': zip({ '装配.bin': opaque }),
  })
  const viewer = ui(page)
  const check = async () => {
    await expect(viewer.locator('.read-summary p')).toHaveText('此格式暂不支持预览')
    await expect(viewer.locator('.read-summary')).not.toContainText(
      /原始数据|DO-NOT|000000|00 01 44|BLENDER-v/,
    )
    await expect(viewer.locator('.read-plain, .read-hex, pre')).toHaveCount(0)
    await expect(viewer.getByRole('button', { name: '下载', exact: true })).toBeVisible()
  }
  if (!isMobile) {
    await page.getByRole('button', { name: '图纸.blend', exact: true }).click()
    await press(page, '预览栏')
    const pane = page.locator('.inspection-pane .read-summary')
    await expect(pane).toHaveText('BLEND此格式暂不支持预览')
    await press(page, '预览栏')
  }
  for (const name of ['工程.blend', '图纸.blend', '存档.xyz']) {
    await press(page, name)
    await check()
    await close(page)
  }
  await press(page, '压缩文件.zip')
  await press(page, '预览 装配.bin')
  await check()
  await press(page, '返回压缩包')
  await close(page)
})

test('Mail, calendar, legacy text, PSD composite, palette, Blender and font previews render useful content', async ({
  page,
}) => {
  const psd = Buffer.alloc(40 + 2 * 2 * 3)
  psd.write('8BPS')
  psd.writeUInt16BE(1, 4)
  psd.writeUInt16BE(3, 12)
  psd.writeUInt32BE(2, 14)
  psd.writeUInt32BE(2, 18)
  psd.writeUInt16BE(8, 22)
  psd.writeUInt16BE(3, 24)
  psd.fill(255, 40, 44)
  const blend = Buffer.alloc(60)
  blend.write('BLENDER-v402TEST')
  blend.writeUInt32LE(24, 16)
  blend.writeUInt32LE(2, 36)
  blend.writeUInt32LE(2, 40)
  blend.fill(255, 44)
  await upload(page, {
    '邀请.ics': 'BEGIN:VEVENT\r\nSUMMARY:Workshop\r\nDTSTART:20261212T120000Z\r\nEND:VEVENT',
    '信息.eml':
      'Subject: Hello\r\nFrom: Alice <alice@example.test>\r\nContent-Type: text/plain\r\n\r\nSample body',
    '设计.psd': psd,
    '模型.blend': blend,
    '简报.rtf': '{\\rtf1\\ansi Title\\par Message\\par \\u20013?\\u25991?}',
    '样稿.gpl': 'GIMP Palette\n34 68 102 Blue\n255 0 255 Purple',
    '字体.woff2': readFileSync('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'),
  })
  const dialog = ui(page)
  for (const [name, expected] of [
    ['邀请.ics', 'Workshop'],
    ['信息.eml', 'Sample body'],
    ['简报.rtf', '中文'],
    ['样稿.gpl', '#224466'],
    ['字体.woff2', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  ]) {
    await press(page, name)
    await expect(dialog.locator('.reader-scroll')).toContainText(expected)
    await close(page)
  }
  for (const name of ['设计.psd', '模型.blend']) {
    await press(page, name)
    await expect
      .poll(() => dialog.locator('.read-picture').evaluate((i: HTMLImageElement) => i.naturalWidth))
      .toBe(2)
    await close(page)
  }
})
