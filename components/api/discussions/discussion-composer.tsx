'use client'

import { useState } from 'react'

export function DiscussionComposer({ slug, parentId, onPosted, onCancel }: {
  slug: string
  parentId?: string | null
  onPosted: () => void
  onCancel?: () => void
}) {
  const [body, setBody] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (pending || !body.trim()) return
    setPending(true)
    setError('')
    try {
      const response = await fetch(`/api/content/me/articles/${encodeURIComponent(slug)}/discussions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ body, parentId: parentId || undefined }),
      })
      const result = await response.json().catch(() => null) as { error?: { message?: string } } | null
      if (!response.ok) throw new Error(result?.error?.message || 'Your comment could not be posted.')
      setBody('')
      onPosted()
    } catch (postError) {
      setError(postError instanceof Error ? postError.message : 'Your comment could not be posted.')
    } finally {
      setPending(false)
    }
  }

  return <div className="discussion-composer">
    <label className="sr-only" htmlFor="discussion-body">{parentId ? 'Reply' : 'Comment'}</label>
    <textarea id="discussion-body" value={body} onChange={(event) => setBody(event.target.value)} maxLength={5000} rows={3} placeholder={parentId ? 'Write a reply…' : 'Join the discussion…'} />
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <div className="review-actions">
      <button className="button button-dark" type="button" disabled={pending || !body.trim()} onClick={() => void submit()}>{pending ? 'Posting…' : parentId ? 'Post reply' : 'Post comment'}</button>
      {onCancel && <button className="button button-outline" type="button" onClick={onCancel}>Cancel</button>}
    </div>
  </div>
}
