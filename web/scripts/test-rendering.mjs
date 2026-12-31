// Exercise the unaccelerated path on demand e.g. for older webviews and CI.
// The application and the registry sources are identical in both test modes.
export async function rendering(page) {
  if (process.env.PF_TEST_NO_GL !== '1') return
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (String(type).includes('webgl')) return null
      return get.call(this, type, ...rest)
    }
  })
}

// Keep the accessibility contract and touch vs. desktop invocation shared.
export const btn = (p, name) =>
  p
    .getByRole('button', { name, exact: true })
    .or(p.getByRole('tab', { name, exact: true }))
    .or(p.getByRole('radio', { name, exact: true }))
export async function press(p, name) {
  const buttonToPress = btn(p, name).first()
  await buttonToPress.waitFor({ state: 'attached' })
  const mode = await buttonToPress.evaluate((el) =>
    el.matches('.wide .file-row .open-item')
      ? 'file'
      : el.closest('.wide .clip-entry')
        ? 'record'
        : el.closest('.wide .clip-compose')
          ? 'clipboard'
          : '',
  )
  if (mode === 'file') return buttonToPress.dblclick()
  // Playwright checks the hit target before moving the mouse. The toolbar
  // may be idle, and a pointer move during the opening flight can miss the
  // final bounds. Wait for the window to settle, then approach the button.
  const viewer = buttonToPress.locator('xpath=ancestor::dialog[1]')
  if (
    await buttonToPress.evaluate((el) => !!el.closest('.wide .photo-view, .wide .file-view:not(.editing)'))
  ) {
    await viewer.evaluate(async (dialog) => {
      const flight = dialog.getAnimations().find((a) => a.id === 'preview-open')
      if (flight) await flight.finished.catch(() => {})
    })
    const box = await buttonToPress.boundingBox()
    if (box) await buttonToPress.page().mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  }
  if (mode === 'record' || mode === 'clipboard')
    await buttonToPress
      .locator(
        'xpath=ancestor::*[contains(@class,"' +
          (mode === 'record' ? 'clip-entry' : 'clip-compose') +
          '")][1]',
      )
      .hover()
  return buttonToPress.click()
}
