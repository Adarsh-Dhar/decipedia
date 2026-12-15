'use client'

import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'

// ReferenceManager: structured editing of the article's reference list while
// keeping the stored format (one source per line) fully compatible with
// existing revisions. Detects DOI/ISBN/URL entries and shows a metadata hint.

type ReferenceManagerProps = {
  value: string
  onChange: (value: string) => void
}

function referenceKind(reference: string): string {
  const trimmed = reference.trim()
  if (/^doi:\s*\S+/i.test(trimmed) || /\b10\.\d{4,9}\/\S+/.test(trimmed)) return 'DOI'
  if (/^isbn:\s*\S+/i.test(trimmed) || /\b97[89][\d -]{10,}/.test(trimmed)) return 'ISBN'
  if (/^https?:\/\//i.test(trimmed)) return 'URL'
  return 'text'
}

const KIND_LABEL: Record<string, string> = { DOI: 'DOI', ISBN: 'ISBN', URL: 'Link', text: 'Note' }

export function ReferenceManager({ value, onChange }: ReferenceManagerProps) {
  const references = value.split('\n')
  const [draft, setDraft] = useState('')

  const update = (index: number, next: string) => {
    const items = [...references]
    items[index] = next
    onChange(items.join('\n'))
  }
  const remove = (index: number) => onChange(references.filter((_, i) => i !== index).join('\n'))
  const move = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= references.length) return
    const items = [...references]
    ;[items[index], items[target]] = [items[target], items[index]]
    onChange(items.join('\n'))
  }
  const add = () => {
    const trimmed = draft.trim()
    if (!trimmed) return
    onChange(references.length ? `${value.replace(/\n+$/, '')}\n${trimmed}` : trimmed)
    setDraft('')
  }

  return <div className="reference-manager">
    {references.filter((line) => line.trim()).length === 0 && <p className="reference-manager-empty">No references yet — add sources below, one per entry.</p>}
    <ol className="reference-manager-list">
      {references.map((reference, index) => reference.trim() ? (
        <li key={index} className="reference-manager-item">
          <span className={`reference-kind reference-kind-${referenceKind(reference).toLowerCase()}`}>{KIND_LABEL[referenceKind(reference)]}</span>
          <input
            value={reference}
            onChange={(event) => update(index, event.target.value)}
            placeholder="https://example.com/source or doi:10.1234/example"
            aria-label={`Reference ${index + 1}`}
          />
          <span className="reference-manager-actions">
            <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Move reference up"><ArrowUp size={13} /></button>
            <button type="button" onClick={() => move(index, 1)} disabled={index === references.length - 1} aria-label="Move reference down"><ArrowDown size={13} /></button>
            <button type="button" onClick={() => remove(index)} aria-label="Remove reference"><X size={13} /></button>
          </span>
        </li>
      ) : null)}
    </ol>
    <div className="reference-manager-add">
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add() } }}
        placeholder="Add a reference URL, DOI, ISBN or note…"
        aria-label="New reference"
      />
      <button type="button" className="button button-outline" onClick={add} disabled={!draft.trim()}><Plus size={14} />Add</button>
    </div>
    <p className="reference-manager-hint">One source per entry — stored exactly as before, so existing revisions stay compatible.</p>
  </div>
}
