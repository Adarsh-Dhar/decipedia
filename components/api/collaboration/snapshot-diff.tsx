'use client'

import type { ApiCollaborationSnapshot } from '@/lib/api-schemas'
import { diffLines } from '@/lib/line-diff'
import { dateLabel } from '../reviews/article-review-page'

export function SnapshotDiff({ before, after }: { before: ApiCollaborationSnapshot; after: ApiCollaborationSnapshot }) {
  const lines = diffLines(before.content || '', after.content || '')
  return <section>
    <p className="proposal-meta">
      Version {before.version} ({before.editor ? `@${before.editor.username}` : 'Contributor'}{before.createdAt ? ` · ${dateLabel(before.createdAt)}` : ''})
      {' → '}
      Version {after.version} ({after.editor ? `@${after.editor.username}` : 'Contributor'}{after.createdAt ? ` · ${dateLabel(after.createdAt)}` : ''})
    </p>
    {before.title !== after.title && <p className="proposal-meta">Title: {before.title || '—'} → {after.title || '—'}</p>}
    {before.topic !== after.topic && <p className="proposal-meta">Topic: {before.topic || '—'} → {after.topic || '—'}</p>}
    <pre className="article-body diff-panel">{lines.map((line, index) => <span key={`${index}-${line.kind}`} className={line.kind === 'added' ? 'diff-added' : line.kind === 'removed' ? 'diff-removed' : ''}>{line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '− ' : '  '}{line.value}{'\n'}</span>)}</pre>
  </section>
}
