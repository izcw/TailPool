import { expect } from '@playwright/test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { btn, press } from './test-rendering.mjs'
import { withLibrary } from './test-library.mjs'

await withLibrary(async ({ desk, page }) => {
  const menu = (p, name) => p.getByRole('menuitem', { name, exact: true })
  const item = (name) => btn(desk, name).first()
  const onItem = async (name, action) => {
    await item(name).click({ button: 'right' })
    await menu(desk, action).click()
  }
  await press(desk, '工作资料')
  await page.locator('.device-cards .device-hit').filter({ hasText: 'Windows-PC' }).tap()
  await press(page, '工作资料')
  await btn(page, '会议纪要.txt').waitFor()
  const tmp = mkdtempSync(join(tmpdir(), 'tp-tree-'))
  const folder = join(tmp, '样本目录')
  try {
    mkdirSync(join(folder, '第二级'), { recursive: true })
    writeFileSync(join(folder, '第二级', '说明.txt'), 'TailPool 060')
    writeFileSync(join(folder, '封面.txt'), 'Cover')
    await press(desk, '新建')
    const picker = desk.waitForEvent('filechooser')
    await menu(desk, '上传整个文件夹').click()
    await (await picker).setFiles(folder)
    await expect(item('样本目录')).toBeVisible({ timeout: 18000 })
    await expect(btn(page, '样本目录')).toBeVisible({ timeout: 18000 })
    console.log('PASS Folder upload and mobile refresh')
    await onItem('样本目录', '传输')
    const dialog = desk.getByRole('dialog', { name: '传输', exact: true })
    for (const action of ['MacBook Pro', '接收箱', '归档', '传输到这里', '完成'])
      await btn(dialog, action).click({ timeout: 18000 })
    await press(desk, '样本目录')
    await press(desk, '第二级')
    await expect(item('说明.txt')).toBeVisible()
    console.log('PASS Nested cross-device transfer')
    await onItem('说明.txt', '重命名')
    const field = desk.locator('.file-row .inline-name input')
    await expect(field).toBeFocused()
    expect(await field.evaluate((el) => [el.selectionStart, el.selectionEnd])).toEqual([0, 2])
    if (process.env.TP_INLINE_SCREEN)
      await desk
        .locator('.file-row:has(.inline-name)')
        .screenshot({ path: process.env.TP_INLINE_SCREEN, animations: 'disabled' })
    await field.press('Escape')
    await expect(item('说明.txt')).toBeVisible()
    await onItem('说明.txt', '重命名')
    await field.fill('确认.txt')
    await field.press('Enter')
    await expect(item('确认.txt')).toBeVisible()
    await desk.keyboard.press('Control+z')
    await expect(item('说明.txt')).toBeVisible({ timeout: 8500 })
    await onItem('说明.txt', '删除')
    await press(desk, '删除')
    await expect(item('说明.txt')).toHaveCount(0)
    await desk.locator('.side-nav').getByRole('button', { name: '回收站' }).click()
    await expect(btn(desk.locator('.restore-sheet'), '说明.txt')).toBeVisible()
    const trash = desk.locator('dialog.restore-sheet')
    const close = trash.locator('.sheet-x')
    await expect(close).toHaveCSS('grid-column-start', '3')
    expect(
      await close.evaluate((button) => button.offsetLeft > button.closest('dialog').offsetWidth / 2),
    ).toBe(true)
    const scroll = trash.locator('.recovery-list')
    const bar = () =>
      scroll.evaluate((el) => {
        const part = (name) => getComputedStyle(el, '::-webkit-scrollbar' + name)
        return {
          width: part('').width,
          track: part('-track').backgroundColor,
          buttons: part('-button').display,
          thumb: part('-thumb').backgroundColor,
        }
      })
    const transparent = 'rgba(0, 0, 0, 0)'
    // Exercise a real overflow even with only one deleted file in the fixture.
    expect(
      await scroll.evaluate((el) => {
        el.style.maxHeight = '48px'
        return el.scrollHeight > el.clientHeight
      }),
    ).toBe(true)
    await close.hover()
    expect(await bar()).toEqual({ width: '4px', track: transparent, buttons: 'none', thumb: transparent })
    await scroll.hover()
    await expect.poll(async () => (await bar()).thumb).not.toBe(transparent)
    await desk.mouse.move(1, 1)
    await expect.poll(async () => (await bar()).thumb).toBe(transparent)
    await scroll.evaluate((el) => el.style.removeProperty('max-height'))
    console.log('PASS Trash close position and hover-only scrollbar')
    if (process.env.TP_TRASH_SCREEN)
      await desk.screenshot({ path: process.env.TP_TRASH_SCREEN, animations: 'disabled' })
    await desk.keyboard.press('Escape')
    await press(desk, '更多')
    await expect(menu(desk, '回收站')).toHaveCount(0)
    await desk.keyboard.press('Escape')
    await desk.locator('.side-nav').getByRole('button', { name: '回收站' }).click()
    await expect(desk.locator('.live-drive > .workspace')).toHaveCSS('filter', /blur\(/)
    const bin = desk.locator('.restore-sheet')
    // Compare layout dimensions, independent of the dialog's opening scale.
    const dimensions = () => bin.evaluate((el) => [el.offsetWidth, el.offsetHeight])
    expect(await dimensions()).toEqual([620, 708])
    await bin.getByRole('searchbox').fill('missing')
    await expect(bin).toContainText('暂无记录')
    expect(await dimensions()).toEqual([620, 708])
    await bin.getByRole('searchbox').fill('')
    await btn(desk.locator('.restore-sheet'), '说明.txt').click()
    await expect(desk.locator('.viewer pre')).toHaveText('TailPool 060')
    await expect(bin).toHaveCSS('filter', /blur\(/)
    await desk.keyboard.press('Escape')
    await expect(desk.locator('.viewer')).toHaveCount(0)
    await expect(bin).toHaveCSS('filter', 'none')
    await expect(desk.locator('.restore-sheet')).toBeVisible()
    await press(desk, '恢复 · 说明.txt')
    await press(desk, '恢复')
    await expect(desk.locator('.restore-sheet [role=status]')).toHaveText('已恢复')
    await desk.keyboard.press('Escape')
    await expect(item('说明.txt')).toBeVisible()
    console.log('PASS Rename, undo, recover')
    await onItem('说明.txt', '编辑')
    const editor = desk.locator('.live-editor')
    await expect(editor).toHaveValue('TailPool 060')
    await editor.fill('TailPool 0.6.0\n共享文件夹已整理完毕。')
    await editor.press('Control+s')
    await expect(editor).toHaveCount(0)
    await onItem('说明.txt', '历史版本')
    await desk.locator('.restore-sheet .tp-row').first().click()
    await expect(desk.locator('.tp-compare pre').last()).toContainText('共享文件夹已整理完毕。')
    if (process.env.TP_RECOVERY_SCREEN)
      await desk
        .locator('.restore-sheet')
        .screenshot({ path: process.env.TP_RECOVERY_SCREEN, animations: 'disabled' })
    await press(desk, '确认回滚')
    await expect(desk.locator('.restore-sheet [role=status]')).toHaveText('已恢复')
    await desk.keyboard.press('Escape')
    await press(desk, '说明.txt')
    await expect(desk.locator('.viewer pre')).toHaveText('TailPool 060')
    await press(desk, '关闭')
    console.log('PASS Version comparison and rollback')
    // Hold the first acknowledgement to exercise the actual queue boundary.
    const send = async (file) => {
      await press(desk, '新建')
      const picker = desk.waitForEvent('filechooser')
      await menu(desk, '上传文件').click()
      await (await picker).setFiles(file)
    }
    const big = join(tmp, '队列测试.bin'),
      second = join(tmp, '后续.txt')
    writeFileSync(big, Buffer.alloc(8388617, 23))
    writeFileSync(second, 'queued')
    const blocked = Promise.withResolvers(),
      released = Promise.withResolvers()
    const offsets = []
    await desk.route('**/upload-part?**', async (route) => {
      const q = new URL(route.request().url()).searchParams
      if (q.get('step') === 'part') {
        offsets.push(q.get('offset'))
        if (offsets.length === 1) {
          blocked.resolve()
          await released.promise
        }
      }
      await route.continue()
    })
    await send(big)
    await blocked.promise
    await press(desk, '暂停上传')
    released.resolve()
    await send(second)
    await press(desk, '上传队列')
    await expect(desk.locator('dialog .tp-row')).toContainText('后续.txt')
    expect(offsets).toEqual(['0'])
    await press(desk.locator('dialog[open]'), '继续上传')
    await expect(item('后续.txt')).toBeVisible({ timeout: 16000 })
    expect(offsets).toEqual(['0', '8388608'])
    await expect(item('队列测试.bin')).toBeVisible()
    console.log('PASS Pause at a verified chunk and continue queued uploads')
    const failed = join(tmp, '重试.txt')
    writeFileSync(failed, 'retry')
    await desk.route('**/upload?**', (r) => r.fulfill({ status: 507, json: { error: '磁盘不足' } }), {
      times: 1,
    })
    await send(failed)
    await expect(desk.getByText('磁盘不足', { exact: true })).toBeVisible()
    await press(desk, '传输记录')
    await desk.getByRole('button', { name: /重试上传.*重试.txt/ }).click()
    await expect(btn(desk, '定位 · 重试.txt')).toBeVisible({ timeout: 10000 })
    console.log('PASS Retry after a disk-space error')
    await press(desk, '设置')
    await press(desk, '权限与活动记录')
    await press(desk, '活动记录')
    await expect(desk.locator('dialog .tp-row').filter({ hasText: '恢复' }).first()).toBeVisible()
    console.log('PASS Local activity panel')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
