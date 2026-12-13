'use client'

import { useState } from 'react'
import type { ApiDiscussion } from '@/lib/api-schemas'

const REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'misinformation', label: 'Misinformation' },
  { value: 'off_topic', label: 'Off topic' },
  { value: 'other', label: 'Other' },
] as const

export function DiscussionReportDialog({ discussionId, onClose, onReported }: { discussionId: string; onClose: () => void; onReported: () => void }) {
  const [reason, setReason] = useState<string>('spam')
  const [details, setDetails] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const response = await fetch(`/api/content/me/discussions/${encodeURIComponent(discussionId)}/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ reason, details: details || undefined }),
      })
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'The report could not be submitted.')
      onReported()
      onClose()
    } catch (reportError) {
      setError(reportError instanceof Error ? reportError.message : 'The report could not be submitted.')
    } finally {
      setPending(false)
    }
  }

  return <div className="report-dialog" role="dialog" aria-label="Report discussion">
    <h3>Report this comment</h3>
    <label className="select-wrap"><span className="sr-only">Reason</span>
      <select value={reason} onChange={(event) => setReason(event.target.value)}>
        {REASONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
    </label>
    <label><span className="sr-only">Details</span>
      <textarea value={details} onChange={(event) => setDetails(event.target.value)} maxLength={1000} rows={3} placeholder="Optional details for moderators…" />
    </label>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <div className="review-actions">
      <button className="button button-dark" type="button" disabled={pending} onClick={() => void submit()}>{pending ? 'Reporting…' : 'Submit report'}</button>
      <button className="button button-outline" type="button" onClick={onClose}>Cancel</button>
    </div>
  </div>
}
