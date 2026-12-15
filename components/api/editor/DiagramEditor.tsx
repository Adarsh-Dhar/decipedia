'use client'

import { useState } from 'react'
import type { EditorCommands } from './MarkdownEditor'

// DiagramEditor: inserts a Mermaid diagram fence. Content renders as a
// highlighted code block through the sanitized Markdown pipeline — diagrams
// are never executed as arbitrary HTML.

export function DiagramEditor({ commands, onInsert }: { commands: EditorCommands; onInsert?: () => void }) {
  const [open, setOpen] = useState(false)
  const [source, setSource] = useState('graph TD\n  A[Start] --> B[End]')

  const insert = () => {
    const body = source.trim() || 'graph TD\n  A[Start] --> B[End]'
    commands.insert(`\n\`\`\`mermaid\n${body}\n\`\`\`\n`)
    setOpen(false)
    onInsert?.()
  }

  if (!open) {
    return <button type="button" title="Insert Mermaid diagram" aria-label="Insert Mermaid diagram" onClick={() => setOpen(true)}>◇</button>
  }
  return <span className="diagram-editor">
    <textarea
      value={source}
      onChange={(event) => setSource(event.target.value)}
      rows={4}
      aria-label="Mermaid diagram source"
      placeholder="graph TD{'
'}  A[Start] --> B[End]"
    />
    <button type="button" onClick={insert}>Insert</button>
    <button type="button" onClick={() => setOpen(false)}>Cancel</button>
  </span>
}
