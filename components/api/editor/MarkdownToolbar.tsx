'use client'

import { useState } from 'react'
import type { EditorCommands } from './MarkdownEditor'
import { CitationPicker } from './CitationPicker'

// Formatting toolbar for the Markdown editor. Every action maps to plain
// Markdown so the stored revision format stays unchanged.

const BUTTONS: { label: string; title: string; run: (commands: EditorCommands) => void }[] = [
  { label: 'B', title: 'Bold (⌘B)', run: (c) => c.wrap('**', '**', 'bold text') },
  { label: 'I', title: 'Italic (⌘I)', run: (c) => c.wrap('*', '*', 'italic text') },
  { label: 'H', title: 'Heading', run: (c) => c.block('## ') },
  { label: 'H1', title: 'Title heading', run: (c) => c.block('# ') },
  { label: '•', title: 'Bulleted list', run: (c) => c.block('- ') },
  { label: '1.', title: 'Numbered list', run: (c) => c.block('1. ') },
  { label: '❝', title: 'Blockquote', run: (c) => c.block('> ') },
  { label: '</>', title: 'Code', run: (c) => c.wrap('`', '`', 'code') },
  { label: '```', title: 'Code block', run: (c) => c.insert('```\n\n```') },
  { label: '🔗', title: 'Link (⌘K)', run: (c) => c.wrap('[', '](https://)', 'link text') },
  { label: 'Table', title: 'Insert table', run: (c) => c.insert('| Column A | Column B |\n| --- | --- |\n|  |  |\n') },
]

export function MarkdownToolbar({ commands, references = [], extra }: {
  commands: EditorCommands
  references?: string[]
  extra?: React.ReactNode
}) {
  const [citeOpen, setCiteOpen] = useState(false)
  return <div className="markdown-toolbar editor-toolbar" role="toolbar" aria-label="Markdown formatting">
    {BUTTONS.map((button) => (
      <button key={button.title} type="button" title={button.title} aria-label={button.title} onClick={() => button.run(commands)}>
        {button.label}
      </button>
    ))}
    {references.length > 0 && (
      <span className="markdown-toolbar-cite">
        <button type="button" title="Insert citation from references" aria-expanded={citeOpen} onClick={() => setCiteOpen((open) => !open)}>Cite</button>
        {citeOpen && <CitationPicker references={references} onPick={(markdown) => { commands.insert(markdown); setCiteOpen(false) }} onClose={() => setCiteOpen(false)} />}
      </span>
    )}
    {extra}
  </div>
}
