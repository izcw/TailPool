import { useLayoutEffect, useReducer, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Editor, type ChainedCommands } from '@tiptap/core'
import {
  Bold,
  Italic,
  Strikethrough,
  Heading1,
  Heading2,
  Code2,
  SquareCode,
  TextQuote,
  List,
  ListOrdered,
  ListChecks,
  Table,
  Plus,
  Link,
  Unlink,
  Undo2,
  Redo2,
  Check,
  X,
  type LucideIcon,
} from 'lucide-react'
import { GlassButtonGroupSeparator } from '@/components/liquid-glass/glass-button-group'
import { GlassTools, IconButton } from './GlassUI'
import { useT } from './controls'
import { createMarkdown, publicLink, splitMarkdown } from './markdown'
import './markdown.css'

type Props = {
  value: string
  file?: string
  tools: HTMLDivElement | null
  editable: boolean
  change: (snapshot?: () => string) => void
  showSource: () => void
}

export default function MarkdownDocument({ value, file, tools, editable, change, showSource }: Props) {
  const t = useT()
  const node = useRef<HTMLDivElement>(null)
  const [editor, mount] = useState<Editor>()
  const [initial] = useState(() => splitMarkdown(value))
  const [, updateTools] = useReducer((v) => v + 1, 0)

  // Keep one document, selection and undo stack for the entire visual session.
  // Rebuilding the editor on each keystroke would also break Chinese IME input.
  useLayoutEffect(() => {
    let instance: Editor
    const { extensions, codec } = createMarkdown(file)
    try {
      instance = new Editor({
        element: node.current!,
        editable: false,
        injectCSS: false,
        extensions,
        content: codec.parse(initial.content),
        editorProps: {
          attributes: { class: 'markdown-body', spellcheck: 'false', autocapitalize: 'off' },
          handleClick: (_view, _pos, event) => {
            const link = (event.target as Element).closest('a')
            if (!link) return false
            const href = link.getAttribute('href') || ''
            if (!publicLink(href) || instance.isEditable) {
              event.preventDefault()
              return true
            }
            return false
          },
          // Paste plain text / Markdown. Never insert HTML from the clipboard.
          transformPastedHTML: () => '',
          handlePaste: (view, e) => {
            const plain = e.clipboardData?.getData('text/plain')
            if (!plain || !instance.isEditable) return false
            if (instance.isActive('codeBlock') || !/[\n*_`#\[]/.test(plain)) {
              view.dispatch(view.state.tr.insertText(plain))
            } else {
              try {
                const { content } = codec.parse(plain)
                // Inline pastes keep the surrounding paragraph and marks.
                const fragment =
                  content?.length === 1 && content[0].type === 'paragraph' ? content[0].content : content
                if (!fragment?.length || !instance.commands.insertContent(fragment))
                  view.dispatch(view.state.tr.insertText(plain))
              } catch {
                view.dispatch(view.state.tr.insertText(plain))
              }
            }
            return true
          },
        },
      })
    } catch {
      showSource()
      return
    }
    const original = instance.state.doc
    const header = initial.header && !initial.header.endsWith('\n') ? initial.header + '\n' : initial.header
    instance.on('update', ({ editor: active }) => {
      if (!active.isEditable) return
      // ProseMirror documents are immutable. Hold the current revision, then
      // serialize once on save / source switch, not on each keystroke.
      const doc = active.state.doc
      change(doc.eq(original) ? undefined : () => header + codec.serialize(doc.toJSON()) + initial.ending)
    })
    instance.on('transaction', ({ transaction }) => {
      if (transaction.selectionSet || transaction.storedMarksSet || transaction.docChanged) updateTools()
    })
    mount(instance)
    return () => instance.destroy()
  }, [initial, file, change])

  useLayoutEffect(() => {
    if (!editor) return
    editor.setEditable(editable, false)
    const el = editor.view.dom
    el.setAttribute(
      'aria-label',
      editable ? t('编辑内容', 'File contents') : t('Markdown 预览', 'Markdown preview'),
    )
    el.setAttribute('role', editable ? 'textbox' : 'document')
    if (editable) {
      el.setAttribute('aria-multiline', 'true')
      editor.commands.focus(undefined, { scrollIntoView: false })
    } else el.removeAttribute('aria-multiline')
  }, [editor, editable, t])

  return (
    <div className="markdown-document">
      {editable && editor && tools && createPortal(<FormattingBar editor={editor} />, tools)}
      <div className="markdown-scroll" ref={node} />
    </div>
  )
}

function FormattingBar({ editor }: { editor: Editor }) {
  const t = useT()
  const [url, editLink] = useState<string>()
  const apply = (command: (c: ChainedCommands) => ChainedCommands) => {
    command(editor.chain().focus()).run()
  }
  const tool = (
    icon: LucideIcon,
    label: string,
    command: (c: ChainedCommands) => ChainedCommands,
    active?: boolean,
  ) => <IconButton icon={icon} label={label} aria-pressed={active} onClick={() => apply(command)} />
  const link = editor.isActive('link')
  if (url !== undefined) {
    const target = url.trim()
    function cancel() {
      editLink(undefined)
      editor.commands.focus()
    }
    return (
      <form
        className="md-link"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            cancel()
          }
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (!publicLink(target)) return
          const chain = editor.chain().focus().extendMarkRange('link')
          if (!link && editor.state.selection.empty) {
            chain
              .insertContent({
                type: 'text',
                text: target,
                marks: [{ type: 'link', attrs: { href: target } }],
              })
              .run()
          } else chain.setLink({ href: target }).run()
          editLink(undefined)
        }}
      >
        <input
          aria-label={t('链接地址', 'Link address')}
          type="url"
          placeholder="https://"
          value={url}
          onChange={(e) => editLink(e.target.value)}
          autoFocus
        />
        {link && (
          <IconButton
            icon={Unlink}
            label={t('移除链接', 'Unlink')}
            onClick={() => {
              editor.chain().focus().extendMarkRange('link').unsetLink().run()
              editLink(undefined)
            }}
          />
        )}
        <IconButton icon={X} label={t('取消', 'Cancel')} onClick={cancel} />
        <IconButton
          icon={Check}
          type="submit"
          label={t('应用链接', 'Apply link')}
          disabled={!publicLink(target)}
        />
      </form>
    )
  }
  return (
    <GlassTools compact label={t('排版工具', 'Formatting')} className="md-toolbar">
      <div className="md-format" onMouseDown={(e) => e.preventDefault()}>
        {tool(
          Heading1,
          t('一级标题', 'Heading 1'),
          (c) => c.toggleHeading({ level: 1 }),
          editor.isActive('heading', { level: 1 }),
        )}
        {tool(
          Heading2,
          t('二级标题', 'Heading 2'),
          (c) => c.toggleHeading({ level: 2 }),
          editor.isActive('heading', { level: 2 }),
        )}
        {tool(Bold, t('加粗', 'Bold'), (c) => c.toggleBold(), editor.isActive('bold'))}
        {tool(Italic, t('斜体', 'Italic'), (c) => c.toggleItalic(), editor.isActive('italic'))}
        {tool(
          Strikethrough,
          t('删除线', 'Strikethrough'),
          (c) => c.toggleStrike(),
          editor.isActive('strike'),
        )}
        <IconButton
          icon={Link}
          label={t('插入链接', 'Insert link')}
          aria-pressed={link}
          onClick={() => editLink(editor.getAttributes('link').href || '')}
        />
        <GlassButtonGroupSeparator />
        {tool(List, t('无序列表', 'Bullet list'), (c) => c.toggleBulletList(), editor.isActive('bulletList'))}
        {tool(
          ListOrdered,
          t('有序列表', 'Numbered list'),
          (c) => c.toggleOrderedList(),
          editor.isActive('orderedList'),
        )}
        {tool(ListChecks, t('任务列表', 'Task list'), (c) => c.toggleTaskList(), editor.isActive('taskList'))}
        {tool(TextQuote, t('引用', 'Quote'), (c) => c.toggleBlockquote(), editor.isActive('blockquote'))}
        {tool(Code2, t('行内代码', 'Inline code'), (c) => c.toggleCode(), editor.isActive('code'))}
        {tool(
          SquareCode,
          t('代码块', 'Code block'),
          (c) => c.toggleCodeBlock(),
          editor.isActive('codeBlock'),
        )}
        {editor.isActive('table') ? (
          <>
            {tool(Plus, t('下方插入行', 'Add row below'), (c) => c.addRowAfter())}
            {tool(Table, t('右侧插入列', 'Add column after'), (c) => c.addColumnAfter())}
          </>
        ) : (
          tool(Table, t('插入表格', 'Insert table'), (c) =>
            c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
          )
        )}
        <GlassButtonGroupSeparator />
        <IconButton
          icon={Undo2}
          label={t('撤销', 'Undo')}
          disabled={!editor.can().undo()}
          onClick={() => editor.commands.undo()}
        />
        <IconButton
          icon={Redo2}
          label={t('重做', 'Redo')}
          disabled={!editor.can().redo()}
          onClick={() => editor.commands.redo()}
        />
      </div>
    </GlassTools>
  )
}
