import { expect } from '@playwright/test'
import { btn, press } from './test-rendering.mjs'
import { withLibrary } from './test-library.mjs'

await withLibrary(async ({ desk, page }) => {
  const menu = (p, name) => p.getByRole('menuitem', { name, exact: true })
  const finger = async (hit) => {
    const box = await hit.boundingBox()
    const touch = {
      pointerType: 'touch',
      pointerId: 11,
      bubbles: true,
      isPrimary: true,
      button: 0,
      clientX: box.x + box.width * 0.7,
      clientY: box.y + box.height * 0.5,
    }
    await hit.dispatchEvent('pointerdown', touch)
    return (kind, dx = 0, dy = 0, target = hit) =>
      target.dispatchEvent('pointer' + kind, {
        ...touch,
        clientX: touch.clientX + dx,
        clientY: touch.clientY + dy,
      })
  }
  const swipe = async (hit, next = hit) => {
    const send = await finger(hit)
    await send('move', -33, 3)
    await send('move', -110, 85, next)
    await send('up', -110, 85, next)
  }
  const hold = async (hit) => {
    const send = await finger(hit)
    await expect(page.locator('.popover.floating')).toBeVisible({ timeout: 3500 })
    await send('move', 4, 4)
    await send('up', 4, 4)
    await expect(page.locator('.popover.floating')).toBeVisible()
  }
  const host = page.locator('.device-hit').filter({ hasText: 'Windows-PC' })
  const peer = page.locator('.device-hit').filter({ hasText: 'MacBook Pro' })
  const shortcuts = page.locator('.swiped .swipe-actions')
  await swipe(host)
  await expect(btn(shortcuts, '移除')).toHaveCount(0)
  await btn(shortcuts, '更多').tap()
  await expect(menu(page, '重命名')).toBeVisible()
  await page.keyboard.press('Escape')
  await press(page, '列表视图')
  await swipe(peer, host)
  await expect(btn(shortcuts, '移除')).toBeVisible()
  await btn(shortcuts, '移除').tap()
  await press(page, '取消')
  await expect(peer).toBeVisible()
  await host.focus()
  await hold(peer)
  await expect(menu(page, '连接设置')).toBeVisible()
  await host.tap()
  await expect(page.locator('.popover')).toHaveCount(0)
  await expect(host).toBeVisible()
  const before = await page.locator('.device-hit strong').allTextContents()
  await peer.focus()
  const send = await finger(host)
  await expect(page.locator('.popover.floating')).toBeVisible()
  await send('move', 0, 95)
  await expect(page.locator('.popover')).toHaveCount(0)
  await send('up', 0, 95)
  await expect.poll(() => page.locator('.device-hit strong').allTextContents()).not.toEqual(before)
  await host.tap()
  console.log('PASS Swipe across device rows, hold before release, dismiss, reorder and open')
  const item = btn(page, '工作资料')
  const edit = page.locator('dialog.edit-share')
  const field = edit.getByLabel('共享名称')
  await expect(item).toBeVisible()
  if (await page.locator('.files.shares.grid').count()) await press(page, '列表视图')
  await swipe(item)
  await btn(shortcuts, '编辑').tap()
  await expect(field).toHaveValue('工作资料')
  await press(edit, '关闭')
  await expect(edit).toHaveCount(0)
  await hold(item)
  await menu(page, '编辑共享文件夹').tap()
  await expect(field).toHaveValue('工作资料')
  await field.fill('照片')
  await press(edit, '保存')
  await expect(edit.getByRole('alert')).toContainText('已被使用')
  await field.fill('工作归档')
  await press(edit, '只读')
  await press(edit, '保存')
  await press(page, '取消')
  await expect(edit).toBeVisible()
  await press(edit, '保存')
  await press(page, '确认更改')
  await expect(btn(page, '工作归档')).toBeVisible({ timeout: 15000 })
  await expect(btn(desk, '工作归档')).toBeVisible({ timeout: 17000 })
  await hold(btn(page, '工作归档'))
  await menu(page, '编辑共享文件夹').tap()
  await expect(btn(edit, '读写')).toBeDisabled()
  await press(edit, '关闭')
  await btn(desk, '工作归档').click({ button: 'right' })
  await menu(desk, '共享设置').click()
  await press(desk, '编辑共享文件夹 · 工作归档')
  const editor = desk.locator('dialog.edit-share')
  await editor.getByLabel('共享名称').fill('工作资料')
  await press(editor, '读写')
  await press(editor, '保存')
  await press(desk, '确认更改')
  await expect(editor).toHaveCount(0)
  await expect(btn(desk, '编辑共享文件夹 · 工作资料')).toBeVisible()
  await press(desk, '关闭')
  await press(desk, '工作资料')
  await expect(btn(desk, '会议纪要.txt')).toBeVisible()
  console.log(
    'PASS Share label, collision, confirmation, propagation, local access restoration and original files',
  )
})
