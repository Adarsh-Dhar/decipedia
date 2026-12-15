'use client'

import { useEffect, useRef } from 'react'

// CitationPicker: inserts a Markdown link for one of the article's listed
// references at the editor cursor. References may be bare URLs or
// "title — url" style lines; only http(s) URLs become links.

function referenceParts(reference: string): { label: string; url: string | null } {
  const trimmed = reference.trim()
  const urlMatch = trimmed.match(/https?:\/\/\S+/)
  if (urlMatch) {
    const url = urlMatch[0].replace(/[),.;]+$/, '')
    const label = trimmed.replace(url, '').replace(/[—–\-|]\s*$/, '').trim() || url
    return { label, url }
  }
  return { label: trimmed, url: null }
}

export function CitationPicker({ references, onPick, onClose }: {
  references: string[]
  onPick: (markdown: string) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose()
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return <div className="citation-picker" role="dialog" aria-label="Insert citation" ref={ref}>
    <p className="citation-picker-hint">Choose a reference to cite:</p>
    <ul>
      {references.map((reference, index) => {
        const { label, url } = referenceParts(reference)
        return <li key={index}>
          <button
            type="button"
            disabled={!url}
            title={url || 'No URL — cannot link'}
            onClick={() => onPick(`[${label}](${url})`)}
          >
            {label}
          </button>
        </li>
      })}
    </ul>
  </div>
}
