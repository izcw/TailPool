import { parse, type DefaultTreeAdapterTypes as HTML } from 'parse5'
import type { Article, Block } from './types'

const skip = new Set([
  'head',
  'iframe',
  'script',
  'style',
  'svg',
  'canvas',
  'object',
  'embed',
  'form',
  'input',
  'template',
  'button',
  'noscript',
  'audio',
  'video',
  'math',
])
const headings = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const sections = new Set([
  'p',
  'div',
  'article',
  'section',
  'header',
  'footer',
  'br',
  'tr',
  'li',
  'pre',
  'blockquote',
  'hr',
  ...headings,
])

// Convert to a reading view with an inert parser. No DOM insertion, link
// navigation, HTML resource requests, CSS or script execution are involved.
export async function markup(
  value: string,
  compact: boolean,
  picture?: (src: string, alt?: string) => Promise<Block | undefined>,
): Promise<Article> {
  const maximum = compact ? 12000 : 600000
  const doc = parse(value.slice(0, maximum))
  const blocks: Block[] = []
  type Part = 'p' | 'title' | 'heading' | 'code' | 'bullet' | 'quote'
  let text = '',
    part: Part = 'p',
    remaining = compact ? 2000 : 400000,
    visits = 0
  function save() {
    const s = text.trim()
    if (s) {
      blocks.push({ kind: part, text: part === 'code' ? s : s.replace(/\s+/g, ' ') })
      remaining -= s.length
    }
    text = ''
  }
  async function walk(node: HTML.Node, depth: number) {
    if (remaining < 0 || depth > 60 || blocks.length >= (compact ? 9 : 2200) || ++visits > 50000) return
    if (node.nodeName === '#text' && 'value' in node) {
      text += node.value
      return
    }
    if (!('childNodes' in node)) return
    const tag = node.nodeName
    if (skip.has(tag) || ('attrs' in node && node.attrs.some((a) => a.name === 'hidden'))) return
    if (tag === 'img' && 'attrs' in node) {
      const alt = node.attrs.find((a) => a.name === 'alt')?.value
      const source = node.attrs.find((a) => a.name === 'src')?.value
      const img = source && picture ? await picture(source, alt) : undefined
      if (img) {
        save()
        blocks.push(img)
      } else if (alt) text += ' ' + alt + ' '
      return
    }
    const before = part
    if (sections.has(tag)) {
      save()
      if (headings.has(tag)) part = tag === 'h1' ? 'title' : 'heading'
      else if (tag === 'li') part = 'bullet'
      else if (tag === 'pre') part = 'code'
      else if (tag === 'blockquote') part = 'quote'
    }
    if (tag === 'td' || tag === 'th') text += '\t'
    for (const child of node.childNodes) await walk(child, depth + 1)
    if (sections.has(tag)) {
      save()
      part = before
    }
  }
  await walk(doc, 0)
  save()
  return {
    kind: 'article',
    blocks,
    partial: value.length > maximum || remaining < 0 || visits >= 50000 || blocks.length >= 2200,
  }
}
