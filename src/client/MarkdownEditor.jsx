import { h, useEffect, useRef, useState } from './react-shim.js'
import { Editor, defaultValueCtx, editorViewCtx, editorViewOptionsCtx, rootCtx } from '@milkdown/core'
import {
  commonmark, createCodeBlockCommand, toggleBlockquoteCommand, toggleBulletListCommand,
  toggleEmphasisCommand, toggleInlineCodeCommand, toggleOrderedListCommand, toggleStrongCommand,
  turnIntoTextCommand, wrapInHeadingCommand,
} from '@milkdown/preset-commonmark'
import { gfm, toggleStrikethroughCommand, toggleTaskListCommand } from '@milkdown/preset-gfm'
import { history } from '@milkdown/plugin-history'
import { listener, listenerConfigCtx, listenerCtx } from '@milkdown/plugin-listener'
import { clipboard } from '@milkdown/plugin-clipboard'
import { trailing } from '@milkdown/plugin-trailing'
import { callCommand } from '@milkdown/utils'

const TOOLS = [
  { id: 'text', label: '正文', title: '正文段落', command: turnIntoTextCommand },
  { id: 'h1', label: 'H1', title: '一级标题', command: wrapInHeadingCommand, payload: 1 },
  { id: 'h2', label: 'H2', title: '二级标题', command: wrapInHeadingCommand, payload: 2 },
  { id: 'strong', label: 'B', title: '粗体（Ctrl/⌘+B）', command: toggleStrongCommand, className: 'is-bold' },
  { id: 'emphasis', label: 'I', title: '斜体（Ctrl/⌘+I）', command: toggleEmphasisCommand, className: 'is-italic' },
  { id: 'strike', label: 'S', title: '删除线', command: toggleStrikethroughCommand, className: 'is-strike' },
  { id: 'inline-code', label: '</>', title: '行内代码', command: toggleInlineCodeCommand, className: 'is-mono' },
  { id: 'bullet', label: '• 列表', title: '无序列表', command: toggleBulletListCommand },
  { id: 'ordered', label: '1. 列表', title: '有序列表（自动连续编号）', command: toggleOrderedListCommand },
  { id: 'task', label: '☑ 任务', title: '任务列表（可勾选）', command: toggleTaskListCommand },
  { id: 'quote', label: '❝ 引用', title: '引用块', command: toggleBlockquoteCommand },
  { id: 'code', label: '代码块', title: '代码块', command: createCodeBlockCommand, className: 'is-mono' },
]

/**
 * Typora-like WYSIWYG Markdown editor backed by Milkdown/ProseMirror.
 * The whole description is one rich document rather than independent rows:
 * headings, lists, quotes, tables and code blocks are edited in place and
 * serialized back to Markdown on every change. Enter creates blocks, Backspace
 * merges/removes them, and ordered lists renumber automatically.
 */
export function MarkdownEditor({ value, onChange, disabled = false }) {
  const hostRef = useRef(null)
  const editorRef = useRef(null)
  const onChangeRef = useRef(onChange)
  const disabledRef = useRef(disabled)
  const initialRef = useRef(typeof value === 'string' ? value : '')
  const [status, setStatus] = useState('loading')
  const [errorText, setErrorText] = useState('')
  onChangeRef.current = onChange
  disabledRef.current = disabled

  useEffect(() => {
    const root = hostRef.current
    if (root === null) return undefined
    let disposed = false
    let ready = false
    let lastEmitted = initialRef.current
    let editor = null

    async function mount() {
      try {
        editor = Editor.make()
          .config((ctx) => {
            ctx.set(rootCtx, root)
            ctx.set(defaultValueCtx, initialRef.current)
            ctx.set(listenerConfigCtx, { debounce: 0 })
            ctx.set(editorViewOptionsCtx, {
              editable: () => !disabledRef.current,
              attributes: {
                class: 'kb-milkdown-content',
                'aria-label': 'Markdown 描述编辑器',
                spellcheck: 'false',
              },
            })
            ctx.get(listenerCtx).markdownUpdated((_ctx, markdown) => {
              if (disposed || !ready || markdown === lastEmitted) return
              lastEmitted = markdown
              onChangeRef.current(markdown)
            })
          })
          .use(commonmark)
          .use(gfm)
          .use(history)
          .use(listener)
          .use(clipboard)
          .use(trailing)
        await editor.create()
        if (disposed) {
          await editor.destroy()
          return
        }
        editorRef.current = editor
        ready = true
        setStatus('ready')
      } catch (error) {
        if (disposed) return
        try { await editor?.destroy() } catch { /* already partially destroyed */ }
        setErrorText(error instanceof Error ? error.message : String(error))
        setStatus('error')
      }
    }
    void mount()
    return () => {
      disposed = true
      ready = false
      editorRef.current = null
      if (editor !== null) void editor.destroy().catch(() => {})
    }
  }, [])

  useEffect(() => {
    const editor = editorRef.current
    if (editor === null) return
    try {
      editor.ctx.get(editorViewCtx).setProps({ editable: () => !disabled })
    } catch { /* the view may still be starting up */ }
  }, [disabled, status])

  function runCommand(tool) {
    const editor = editorRef.current
    if (editor === null || disabledRef.current) return
    try {
      editor.action(callCommand(tool.command.key, tool.payload))
      editor.ctx.get(editorViewCtx).focus()
    } catch { /* keep editing; shortcuts remain available */ }
  }

  return (
    <div className={`kb-milkdown-shell ${disabled ? 'is-disabled' : ''}`}>
      <div className="kb-milkdown-tools" role="toolbar" aria-label="Markdown 格式工具">
        {TOOLS.map(tool => (
          <button
            key={tool.id}
            type="button"
            className={`kb-md-tool ${tool.className ?? ''}`}
            title={tool.title}
            aria-label={tool.title}
            disabled={disabled || status !== 'ready'}
            onMouseDown={event => event.preventDefault()}
            onClick={() => runCommand(tool)}
          >{tool.label}</button>
        ))}
      </div>
      {status !== 'error' && (
        <div
          ref={hostRef}
          className={`kb-milkdown ${status === 'loading' ? 'is-loading' : ''} ${disabled ? 'is-disabled' : ''}`}
        />
      )}
      {status === 'error' && (
        <div className="kb-milkdown-fallback">
          <div className="kb-milkdown-error" role="alert">所见即所得编辑器加载失败，已切换为 Markdown 源码输入。{errorText}</div>
          <textarea
            className="kb-input kb-textarea"
            rows={7}
            value={value}
            disabled={disabled}
            aria-label="Markdown 描述源码"
            placeholder="输入 Markdown…"
            onChange={event => onChangeRef.current(event.target.value)}
          />
        </div>
      )}
    </div>
  )
}
