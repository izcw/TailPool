import { expect, test } from '@playwright/test'
import { rendering, press } from '../scripts/test-rendering.mjs'

test('a device root can create a shared folder, ordinary actions start inside it', async ({
  page,
  isMobile,
}) => {
  await rendering(page)
  await page.goto('/#/files/pc')
  const menu = (name: string) => page.getByRole('menuitem', { name, exact: true })
  await press(page, isMobile ? '更多' : '新建')
  for (const label of ['新建文件', '新建文件夹', '添加设备', '上传文件', '上传实况照片'])
    await expect(menu(label)).toHaveCount(0)
  await menu('新建共享文件夹').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('选择磁盘')
  await expect(dialog.getByRole('button', { name: 'C:', exact: true })).toBeVisible()
  await press(dialog, 'D:')
  await expect(dialog.getByRole('button', { name: '共享此文件夹' })).toHaveCount(0)
  await press(dialog, '工作文档')
  await expect(dialog.getByRole('button', { name: '共享此文件夹' })).toBeVisible()
  await expect(dialog).toContainText('D:\\工作文档')
  await press(dialog, '新建文件夹')
  await page.getByRole('textbox', { name: '文件夹名称' }).fill('夏季测试')
  await press(page, '新建并共享')
  const row = page.getByRole('button', { name: '夏季测试', exact: true })
  if (isMobile) await row.tap()
  else await row.dblclick()
  await press(page, isMobile ? '更多' : '新建')
  await expect(menu('上传文件')).toBeEnabled()
  await expect(menu('新建文件')).toBeEnabled()
  await expect(menu('新建共享文件夹')).toHaveCount(0)
})
