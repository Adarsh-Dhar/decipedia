'use client'

import { useCallback, useState, type ReactNode } from 'react'
import { MarkdownToolbar } from './MarkdownToolbar'

// MarkdownEditor: textarea with a formatting toolbar, citation insertion and
// keyboard shortcuts. All edits go through the standard onChange contract so
// the surrounding form stays controlled.

export type EditorCommands = {
  wrap: (before: string, after: string, placeholder?: string) => void
  insert: (text: string) => void
  block: (prefix: string) => void
}

type MarkdownEditorProps = {
  value: string
  onChange: (value: string) => void
  references?: string[]
  placeholder?: string
  rows?: number
  toolbarExtra?: (commands: EditorCommands) => ReactNode
}

export function MarkdownEditor({ value, onChange, references = [], placeholder, rows = 18, toolbarExtra }: MarkdownEditorProps) {
  const [textareaEl, setTextareaEl] = useState<HTMLTextAreaElement | null>(null)

  const apply = useCallback((transform: (text: string, start: number, end: number) => { text: string; caret: number }) => {
    const el = textareaEl
    if (!el) return
    const start = el.selectionStart ?? value.length
    const end = el.selectionEnd ?? value.length
    const result = transform(value, start, end)
    onChange(result.text)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(result.caret, result.caret)
    })
  }, [onChange, value, textareaEl])

  const commands: EditorCommands = {
    wrap: (before, after, placeholder = '') => apply((text, start, end) => {
      const selected = text.slice(start, end) || placeholder
      const next = `${text.slice(0, start)}${before}${selected}${after}${text.slice(end)}`
      return { text: next, caret: start + before.length + selected.length + after.length }
    }),
    insert: (snippet) => apply((text, start, end) => ({
      text: `${text.slice(0, start)}${snippet}${text.slice(end)}`,
      caret: start + snippet.length,
    })),
    block: (prefix) => apply((text, start) => {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1
      const next = `${text.slice(0, lineStart)}${prefix}${text.slice(lineStart)}`
      return { text: next, caret: lineStart + prefix.length }
    }),
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(event.metaKey || event.ctrlKey)) return
    const key = event.key.toLowerCase()
    if (key === 'b') { event.preventDefault(); commands.wrap('**', '**', 'bold text') }
    else if (key === 'i') { event.preventDefault(); commands.wrap('*', '*', 'italic text') }
    else if (key === 'k') { event.preventDefault(); commands.wrap('[', '](https://)', 'link text') }
  }

  return <div className="markdown-editor">
    <MarkdownToolbar commands={commands} references={references} extra={toolbarExtra?.(commands)} />
    <textarea
      ref={setTextareaEl}
      className="api-editor-markdown"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      rows={rows}
      placeholder={placeholder}
      aria-label="Markdown content"
    />
  </div>
}
