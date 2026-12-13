'use client'

import { useState } from 'react'
import type { ApiDiscussion } from '@/lib/api-schemas'
import { DiscussionReportDialog } from './discussion-report-dialog'

function dateLabel(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

export function DiscussionComment({ discussion, depth = 0, onReply, onChanged }: {
  discussion: ApiDiscussion
  depth?: number
  onReply: (parentId: string) => void
  onChanged: () => void
}) {
  const [reporting, setReporting] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const remove = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const response = await fetch(`/api/content/me/discussions/${encodeURIComponent(discussion.id)}`, { method: 'DELETE' })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
        throw new Error(body?.error?.message || 'The comment could not be deleted.')
      }
      onChanged()
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'The comment could not be deleted.')
    } finally {
      setPending(false)
    }
  }

  return <article className={`discussion-comment ${discussion.status === 'deleted' ? 'discussion-deleted' : ''}`} style={depth ? { marginLeft: `${Math.min(depth, 4) * 20}px` } : undefined}>
    <header className="discussion-comment-head">
      <b>{discussion.author ? `@${discussion.author.username}` : 'Contributor'}</b>
      <span className="review-request-meta">{dateLabel(discussion.createdAt)}{discussion.status === 'deleted' ? ' · deleted' : ''}</span>
    </header>
    <p className="discussion-body">{discussion.body}</p>
    {discussion.status !== 'deleted' && <div className="discussion-actions">
      <button className="button button-quiet" type="button" onClick={() => onReply(discussion.id)}>Reply</button>
      <button className="button button-quiet" type="button" onClick={() => setReporting(true)}>Report</button>
      <button className="button button-quiet" type="button" disabled={pending} onClick={() => void remove()}>Delete</button>
    </div>}
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    {reporting && <DiscussionReportDialog discussionId={discussion.id} onClose={() => setReporting(false)} onReported={onChanged} />}
  </article>
}
