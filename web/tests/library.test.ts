import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  canRemove,
  canWrite,
  children,
  deviceOf,
  fileSize,
  forget,
  freeName,
  relocate,
  remove,
  validDestination,
  validName,
} from '../src/model.ts'
import { initialLibrary } from '../src/fixtures.ts'

const lib = initialLibrary()
const get = (id: string) => lib.items.find((x) => x.id === id)!

test('Every demo file has a unique id, a real device and accurate content size', () => {
  assert.equal(new Set(lib.items.map((i) => i.id)).size, lib.items.length)
  for (const item of lib.items) {
    assert.ok(deviceOf(lib, item.id))
    if (item.sample) {
      const binary = readFileSync(new URL('../public' + item.sample, import.meta.url))
      assert.equal(binary.length, item.size)
    }
    if (item.text) assert.equal(Buffer.byteLength(item.text), item.size)
  }
  assert.equal(fileSize(481273), '470 KB')
})

test('Read only is inherited, including delete, upload and move', () => {
  const file = get('pc-guide')
  assert.equal(canWrite(lib, file.id), false)
  assert.equal(canWrite(lib, 'nas'), false)
  assert.equal(canWrite(lib, 'fake'), false)
  assert.equal(canRemove(lib, [get('mac-lake'), file]), false)
  assert.equal(remove(lib, [file]), lib)
  assert.equal(relocate(lib, [file], 'pc-work', 'move'), lib)
  assert.equal(relocate(lib, [get('pc-report')], 'pc-tools', 'copy'), lib)
  assert.notEqual(relocate(lib, [file], 'mac-work', 'copy'), lib)
})

test('A folder cannot be nested under itself or copied into a plain file', () => {
  for (const dest of ['pc-work', 'pc-projects', 'mac-report', 'missing']) {
    assert.equal(validDestination(lib, [get('pc-work')], dest, 'copy'), false)
  }
})

test('Cross-device moves preserve descendants and do not overwrite matching paths', () => {
  const result = relocate(lib, [get('pc-work'), get('pc-report')], 'mac', 'move')
  assert.equal(deviceOf(result, 'pc-plans')?.id, 'mac')
  assert.equal(deviceOf(result, 'pc-report')?.id, 'mac')
  assert.equal(deviceOf(lib, 'pc-report')?.id, 'pc')
  assert.equal(result.history.length, 1)
  const other = relocate(lib, [get('pc-budget')], 'mac-work', 'move')
  assert.equal(children(other, 'mac-work').filter((i) => i.name.endsWith('.xlsx')).length, 2)
  assert.equal(children(other, 'mac-work').find((i) => i.id === 'pc-budget')?.name, '项目预算 (2).xlsx')
})

test('Copies allocate new identities, and deleting a folder also clears its recent items', () => {
  const cloned = relocate(lib, [get('pc-work')], 'pc', 'copy')
  const copyId = cloned.history[0].itemId
  assert.notEqual(copyId, 'pc-work')
  assert.equal(children(cloned, copyId).length, children(lib, 'pc-work').length)
  assert.notEqual(children(cloned, copyId)[0].id, children(lib, 'pc-work')[0].id)
  const after = remove(cloned, [get('pc-work')])
  assert.equal(
    after.items.some((i) => i.id === 'pc-plans'),
    false,
  )
  assert.equal(after.recent.includes('pc-report'), false)
  assert.equal(children(after, copyId).length, 4)
  assert.ok(forget(after, 'pc').items.every((x) => !x.id.startsWith('pc-')))
})

test('Portable names and duplicate checks', () => {
  for (const name of ['..', 'a.', 'NUL', 'COM1.txt', 'a/b', 'a:b', '']) assert.equal(validName(name), false)
  assert.equal(validName('初稿 2.0.txt'), true)
  assert.equal(freeName(lib, 'pc-work', '会议纪要.TXT'), '会议纪要 (2).TXT')
})
