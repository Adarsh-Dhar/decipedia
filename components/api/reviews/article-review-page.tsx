'use client'

import { useState } from 'react'
import useSWR from 'swr'
import type { ApiArticleReviews } from '@/lib/api-schemas'
import { ReviewRequestCard } from './review-request-card'
import { ReviewSummary } from './review-summary'
import { fetchJson, ReviewInbox } from './review-inbox'

export function dateLabel(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

export function ArticleReviewPage({ slug }: { slug: string }) {
  const encoded = encodeURIComponent(slug)
  const reviews = useSWR<ApiArticleReviews>(`/api/content/articles/${encoded}/reviews`, fetchJson<ApiArticleReviews>)
  const [requestError, setRequestError] = useState('')
  const [requesting, setRequesting] = useState(false)
  const [notice, setNotice] = useState('')

  const requestReview = async () => {
    if (requesting) return
    setRequesting(true)
    setRequestError('')
    setNotice('')
    try {
      const response = await fetch(`/api/content/me/articles/${encoded}/review-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: '{}',
      })
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'The review request could not be created.')
      setNotice('Review requested. Community reviewers can now evaluate the current revision.')
      await reviews.mutate()
    } catch (requestFailure) {
      setRequestError(requestFailure instanceof Error ? requestFailure.message : 'The review request could not be created.')
    } finally {
      setRequesting(false)
    }
  }

  if (reviews.isLoading) return <p className="page-loading" role="status">Loading reviews…</p>
  if (reviews.error) return <section className="api-mode-notice" role="alert"><span className="eyebrow">REVIEWS</span><h2>Reviews could not be loaded</h2><p>{reviews.error.message}</p><button className="button button-outline" onClick={() => void reviews.mutate()}>Try again</button></section>

  const data = reviews.data
  return <article className="article-reader">
    <div className="breadcrumbs"><a href={`/articles/${encoded}`}>Article</a><span>/</span><span>Reviews</span></div>
    <span className="article-topic-pill">Community reviewed</span>
    <h1>Reviews for {data?.articleSlug || slug}</h1>
    <p className="article-deck">Community reviews evaluate a specific published revision. They are separate from blockchain verification and never modify the article.</p>
    {data && <ReviewSummary summary={data.summary} />}
    <div className="review-actions">
      <button className="button button-dark" type="button" disabled={requesting} onClick={() => void requestReview()}>{requesting ? 'Requesting…' : 'Request a review'}</button>
      {notice && <p className="api-mode-notice" role="status">{notice}</p>}
      {requestError && <p className="api-mode-notice" role="alert">{requestError}</p>}
    </div>
    {data?.items.length
      ? <div className="review-requests">{data.items.map((request) => <ReviewRequestCard key={request.id} request={request} />)}</div>
      : <div className="empty-state"><h3>No review requests yet</h3><p>Request a review to invite the community to evaluate the current revision.</p></div>}
    <section className="review-inbox-section">
      <h2>Your review inbox</h2>
      <ReviewInbox onChanged={() => void reviews.mutate()} />
    </section>
    <a className="button button-outline" href={`/articles/${encoded}`}>Back to article</a>
  </article>
}
