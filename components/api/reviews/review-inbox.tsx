'use client'

import { useState } from 'react'
import useSWR from 'swr'
import type { ApiReviewRequest } from '@/lib/api-schemas'
import { ReviewRequestCard } from './review-request-card'
import { ReviewSubmissionForm } from './review-submission-form'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
  if (!response.ok) throw new Error(body?.error?.message || `The request failed (${response.status}).`)
  return body as T
}

export function ReviewInbox({ onChanged }: { onChanged: () => void }) {
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const inbox = useSWR<{ items: ApiReviewRequest[] }>(currentUser.data ? '/api/content/me/review-requests' : null, fetchJson<{ items: ApiReviewRequest[] }>)
  const [error, setError] = useState('')

  if (!walletSession.authenticated) {
    return <p className="review-empty">Connect your wallet and sign in to see review requests you can act on.</p>
  }
  if (currentUser.isLoading || inbox.isLoading) return <p className="page-loading" role="status">Loading your review inbox…</p>
  if (inbox.error) return <p className="api-mode-notice" role="alert">{inbox.error.message}</p>

  const items = inbox.data?.items || []
  if (!items.length) return <p className="review-empty">No open review requests right now.</p>

  return <div className="review-inbox">
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    {items.map((request) => <div key={request.id} className="review-inbox-item">
      <ReviewRequestCard request={request} />
      <ReviewSubmissionForm request={request} onSubmitted={() => { setError(''); void inbox.mutate(); onChanged() }} />
    </div>)}
  </div>
}
