'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { ApiEditProposal } from '@/lib/api-schemas'

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null
  if (!response.ok) throw new Error(payload?.error?.message || `The request failed (${response.status}).`)
  return payload as T
}

// Submits this fork's current revision as an edit proposal targeting the
// original article. The backend validates the verified fork relationship,
// snapshots the fork revision as the proposal source, and routes the result
// through the standard review + PublishReviewedRevision merge flow.
export function ForkMergeProposal({ sourceSlug, forkSlug }: { sourceSlug: string; forkSlug: string }) {
  const [open, setOpen] = useState(false)
  const [rationale, setRationale] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<ApiEditProposal | null>(null)

  const submit = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const result = await postJson<{ proposal: ApiEditProposal }>(
        `/api/content/me/articles/${encodeURIComponent(sourceSlug)}/proposals`,
        { forkSlug, rationale },
      )
      setCreated(result.proposal)
      setOpen(false)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'The merge proposal could not be submitted.')
    } finally {
      setPending(false)
    }
  }

  if (created) {
    return <p className="api-mode-notice" role="status">
      Merge proposal created — it is now open for community review on{' '}
      <Link href={`/articles/${encodeURIComponent(sourceSlug)}/proposals`}>{sourceSlug}</Link>.
    </p>
  }

  return <div className="fork-merge-proposal">
    {!open && <button className="button button-outline" type="button" onClick={() => setOpen(true)}>Propose changes back to {sourceSlug}</button>}
    {open && <div className="review-submit-form">
      <label className="review-summary-field"><span>Rationale (optional)</span>
        <textarea value={rationale} onChange={(event) => setRationale(event.target.value)} maxLength={2000} rows={2} placeholder="Why should these fork changes merge upstream?" />
      </label>
      {error && <p className="api-mode-notice" role="alert">{error}</p>}
      <div className="proposal-actions">
        <button className="button button-dark" type="button" disabled={pending} onClick={() => void submit()}>{pending ? 'Submitting…' : 'Submit merge proposal'}</button>
        <button className="button button-quiet" type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>}
  </div>
}
