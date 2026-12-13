'use client'

import { useState } from 'react'
import type { ApiReviewRequest } from '@/lib/api-schemas'

export function ReviewSubmissionForm({ request, onSubmitted }: { request: ApiReviewRequest; onSubmitted: () => void }) {
  const [verdict, setVerdict] = useState<'approved' | 'changes_requested' | 'rejected'>('approved')
  const [summary, setSummary] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const response = await fetch(`/api/content/me/review-requests/${encodeURIComponent(request.id)}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ verdict, summary }),
      })
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'Your review could not be submitted.')
      setSummary('')
      onSubmitted()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Your review could not be submitted.')
    } finally {
      setPending(false)
    }
  }

  return <div className="review-submit-form">
    <label className="select-wrap"><span className="sr-only">Verdict</span>
      <select value={verdict} onChange={(event) => setVerdict(event.target.value as typeof verdict)}>
        <option value="approved">Approve</option>
        <option value="changes_requested">Request changes</option>
        <option value="rejected">Reject</option>
      </select>
    </label>
    <label className="review-summary-field"><span className="sr-only">Review summary</span>
      <textarea value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={2000} rows={3} placeholder="Written feedback for the revision under review…" />
    </label>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <button className="button button-dark" type="button" disabled={pending || !summary.trim()} onClick={() => void submit()}>{pending ? 'Submitting…' : 'Submit review'}</button>
  </div>
}
