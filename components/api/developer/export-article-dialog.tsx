'use client'

import { useState } from 'react'

const FORMATS = ['json', 'md', 'html', 'pdf'] as const

export function ExportArticleDialog({ slug }: { slug: string }) {
  const [open, setOpen] = useState(false)
  return <span className="export-article-dialog">
    {!open && <button className="button button-outline" type="button" onClick={() => setOpen(true)}>Export article</button>}
    {open && <span className="export-formats" role="group" aria-label="Export formats">
      {FORMATS.map((format) => <a key={format} className="button button-quiet" href={`/api/content/articles/${encodeURIComponent(slug)}/export?format=${format}`} download={`article-${slug}.${format}`}>{format.toUpperCase()}</a>)}
      <button className="button button-quiet" type="button" onClick={() => setOpen(false)}>Close</button>
    </span>}
  </span>
}
