'use client'

import { useState } from 'react'
import type { EditorCommands } from './MarkdownEditor'

// EmbedPicker: inserts allowlisted external resources as Markdown links.
// Arbitrary iframe/HTML embeds are never inserted — the sanitized renderer
// would strip them anyway.

const PROVIDERS = [
  { id: 'youtube', label: 'YouTube', pattern: /^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//, placeholder: 'https://www.youtube.com/watch?v=…' },
  { id: 'vimeo', label: 'Vimeo', pattern: /^https:\/\/(www\.)?vimeo\.com\//, placeholder: 'https://vimeo.com/…' },
  { id: 'wikimedia', label: 'Wikimedia Commons', pattern: /^https:\/\/(commons|en\.m)\.wikimedia\.org\//, placeholder: 'https://commons.wikimedia.org/wiki/…' },
  { id: 'arxiv', label: 'arXiv', pattern: /^https:\/\/arxiv\.org\//, placeholder: 'https://arxiv.org/abs/…' },
  { id: 'doi', label: 'DOI', pattern: /^https:\/\/doi\.org\//, placeholder: 'https://doi.org/10.…' },
] as const

export function EmbedPicker({ commands }: { commands: EditorCommands }) {
  const [open, setOpen] = useState(false)
  const [provider, setProvider] = useState<string>(PROVIDERS[0].id)
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')

  const selected = PROVIDERS.find((item) => item.id === provider) || PROVIDERS[0]

  const insert = () => {
    const trimmed = url.trim()
    if (!selected.pattern.test(trimmed)) {
      setError(`Enter a valid ${selected.label} URL.`)
      return
    }
    commands.insert(`[${selected.label} resource](${trimmed})`)
    setUrl('')
    setError('')
    setOpen(false)
  }

  if (!open) {
    return <button type="button" title="Insert allowlisted embed link" aria-label="Insert allowlisted embed link" onClick={() => setOpen(true)}>▣</button>
  }
  return <span className="embed-picker">
    <select value={provider} onChange={(event) => { setProvider(event.target.value); setError('') }} aria-label="Embed provider">
      {PROVIDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
    <input
      value={url}
      onChange={(event) => { setUrl(event.target.value); setError('') }}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); insert() } }}
      placeholder={selected.placeholder}
      aria-label="Embed URL"
    />
    <button type="button" onClick={insert}>Insert</button>
    <button type="button" onClick={() => setOpen(false)}>Cancel</button>
    {error && <span className="embed-picker-error" role="alert">{error}</span>}
  </span>
}
