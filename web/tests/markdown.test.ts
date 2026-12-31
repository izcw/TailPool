import test from 'node:test'
import assert from 'node:assert/strict'
import { getSchema } from '@tiptap/core'
import { createMarkdown, imageSource, publicLink, splitMarkdown } from '../src/markdown.ts'

test('the headless Markdown engine reads and writes GFM, without a browser or React', () => {
  const { codec } = createMarkdown()
  const original = [
    '# 计划',
    '- [ ] A\n- [x] B',
    '> 备注',
    '```js\nconst a = 1\n```',
    '*斜体* **粗体** ~~删除线~~ [文档](https://example.invalid/a) `变量`',
    '| 标题 | 备注 |\n|---|---|\n|1|两段\\|内容|',
  ].join('\n\n')
  const doc = codec.parse(original)
  assert.deepEqual(
    doc.content?.map((node) => node.type),
    ['heading', 'taskList', 'blockquote', 'codeBlock', 'paragraph', 'table'],
  )
  doc.content![1].content![0].attrs!.checked = true
  const saved = codec.serialize(doc)
  assert.match(saved, /^# 计划\n\n- \[x\] A/)
  assert.match(saved, /```js\nconst a = 1\n```/)
  assert.ok(!saved.endsWith('\n'))
  assert.deepEqual(codec.parse(saved), doc)
  assert.equal(codec.serialize(codec.parse(saved)), saved)
})

test('keep the YAML envelope and trailing newlines intact and never interpret HTML tags', () => {
  const { codec } = createMarkdown()
  const header = '---\n标题: 测试\n# 注释\n---\n\n'
  const original = '<script>alert(1)</script>\n\n<img src="file.jpg" />'
  const { header: start, content, ending } = splitMarkdown(header + original + '\n\n')
  assert.equal(start, header)
  assert.equal(ending, '\n\n')
  assert.equal(content, original)
  assert.equal(splitMarkdown('---\n\n分隔符\n\n---\n').header, '')
  const doc = codec.parse(content)
  assert.deepEqual(
    doc.content?.map((node) => node.type),
    ['paragraph', 'paragraph'],
  )
  assert.match(codec.serialize(doc), /&lt;script&gt;/)
  assert.equal(codec.serialize(codec.parse('')), '')
})

test('Markdown links require an explicit public protocol and have no login credentials', () => {
  for (const url of [
    'https://example.invalid/image?a=2',
    'http://example.invalid',
    'mailto:user@example.invalid',
  ])
    assert.equal(publicLink(url), true)
  for (const url of [
    'javascript:alert(1)',
    'blob:foo',
    'file:///tmp/test',
    '//example.invalid',
    'https://u:p@example.invalid',
    'data:image/svg+xml,a',
    'a b',
  ])
    assert.equal(publicLink(url), false)
})

test('Markdown images keep relative paths inside the active service and library', () => {
  const file = '/api/library/nMac/file?share=team&path=work%2Fschedule.md&v=200'
  assert.equal(
    imageSource('image.png', file),
    '/api/library/nMac/file?share=team&path=work%2Fimage.png&preview=1',
  )
  assert.equal(
    imageSource('../img/a%20b.JPG', file),
    '/api/library/nMac/file?share=team&path=img%2Fa+b.JPG&preview=1',
  )
  assert.equal(
    imageSource('./img.png', '/api/file?path=readme.md&share=team'),
    '/api/file?share=team&path=img.png&preview=1',
  )
  assert.equal(imageSource('data:image/png;base64,AA=='), 'data:image/png;base64,AA==')
  for (const image of [
    'https://example.invalid/t.jpg',
    '//example.invalid/t.jpg',
    'file:///x.jpg',
    '%2fetc/p.jpg',
    'a.svg',
    't%3F.png',
    'a%5cb.png',
    '%2e%2e/../out.png',
    'data:image/svg+xml;base64,AA==',
    'img.jpg?',
    'invalid%.jpg',
    'img.png#id',
  ])
    assert.equal(imageSource(image, file), undefined)
  assert.equal(imageSource('a.png', 'https://example.invalid/api/file?share=test&path=t.md'), undefined)
  const { codec } = createMarkdown(file)
  assert.equal(codec.serialize(codec.parse('![图片](../img/a%20b.JPG)')), '![图片](../img/a%20b.JPG)')
})

test('the empty document and image-only paragraphs have valid editing positions', () => {
  const { codec, extensions } = createMarkdown()
  const schema = getSchema(extensions)
  for (const text of ['', '![照片](./a.jpg)', '> ![图片](./a.jpg)', '# 标题\n\n![图](./图.jpg)\n\n正文']) {
    const doc = codec.parse(text)
    schema.nodeFromJSON(doc).check()
    assert.equal(codec.serialize(doc), text)
  }
})
