import { StarterKit } from '@tiptap/starter-kit'
import { MarkdownManager } from '@tiptap/markdown'
import { TableKit, Table, renderTableToMarkdown } from '@tiptap/extension-table'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Paragraph } from '@tiptap/extension-paragraph'
import { Image } from '@tiptap/extension-image'
import { Tokenizer } from 'marked'

// A shared document can come from any authorized device. Do not interpret
// embedded HTML as DOM or let a remote image track when the file is opened.
class PlainHTML extends Tokenizer {
  override html() {
    return undefined
  }
  override tag() {
    return undefined
  }
}

export function publicLink(text: string) {
  if (!/^(https?:\/\/|mailto:)/i.test(text) || /[\s<>]/.test(text)) return false
  try {
    const url = new URL(text)
    return !url.username && !url.password
  } catch {
    return false
  }
}

export function imageSource(src: string, file?: string) {
  if (/^data:image\/(?:png|gif|jpeg|webp|avif);base64,[A-Za-z0-9+/]+=*$/.test(src)) return src
  if (!file || !/^\/api\/(?:library\/[A-Za-z0-9_-]+\/)?file\?/.test(file)) return
  const [base, query] = file.split('?')
  const params = new URLSearchParams(query)
  const path = params.get('path')
  if (!path || !params.has('share')) return
  const parts = path.split('/').slice(0, -1)
  let relative: string
  try {
    relative = decodeURIComponent(src)
  } catch {
    return
  }
  if (/^\/|[:\\?#\0]/.test(relative) || !/\.(?:avif|gif|heic|heif|jpe?g|png|webp)$/i.test(relative)) return
  for (const part of relative.split('/')) {
    if (part === '.') continue
    if (part === '..') {
      if (!parts.length) return
      parts.pop()
    } else if (part) parts.push(part)
    else return
  }
  const result = new URLSearchParams({ share: params.get('share')!, path: parts.join('/'), preview: '1' })
  return base + '?' + result
}

// Keep YAML and the final newline out of the rich text serializer.
export function splitMarkdown(text: string) {
  const header =
    /^---[ \t]*\n(?=[ \t]*(?:#|[^\n:]+:))[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n+|$)/.exec(text)?.[0] ?? ''
  const body = text.slice(header.length)
  let end = body.length
  while (end && body[end - 1] === '\n') end--
  return { header, content: body.slice(0, end), ending: body.slice(end) }
}

class DocumentMarkdown extends MarkdownManager {
  override parse(markdown: string) {
    const doc = super.parse(markdown)
    // ProseMirror always needs a valid paragraph for the insertion point.
    if (!doc.content?.length) doc.content = [{ type: 'paragraph' }]
    return doc
  }
}

// The same headless Markdown codec works in a browser or in Node.
// File URLs affect only the image view. The document always retains the Markdown path.
export function createMarkdown(file?: string) {
  const extensions = [
    StarterKit.configure({
      paragraph: false,
      underline: false,
      trailingNode: false,
      link: {
        autolink: false,
        linkOnPaste: false,
        openOnClick: false,
        isAllowedUri: publicLink,
        HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' },
      },
    }),
    Paragraph.extend({
      // Tiptap unwraps a standalone image for block images by default. Our
      // inline images still need a paragraph, including inside blockquotes.
      parseMarkdown(token, helpers) {
        if (token.tokens?.length === 1 && token.tokens[0].type === 'image')
          return helpers.createNode('paragraph', undefined, helpers.parseInline(token.tokens))
        return this.parent!(token, helpers)
      },
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
      a11y: { checkboxLabel: (node) => node.textContent },
    }),
    // The document serializer already separates blocks. A trailing table
    // must not add another newline on every edit / source toggle.
    TableKit.configure({ table: false }),
    Table.extend({ renderMarkdown: (node, helpers) => renderTableToMarkdown(node, helpers).trim() }),
    Image.extend({
      renderHTML({ node }) {
        const src = imageSource(node.attrs.src, file)
        const alt = String(node.attrs.alt || '')
        return src
          ? ['img', { src, alt, loading: 'lazy', decoding: 'async', draggable: 'false' }]
          : ['span', { class: 'md-image-alt', title: String(node.attrs.src) }, alt || 'Image']
      },
    }).configure({ inline: true, allowBase64: true }),
  ]
  const codec = new DocumentMarkdown({ extensions, markedOptions: { gfm: true, tokenizer: new PlainHTML() } })
  return { extensions, codec }
}
