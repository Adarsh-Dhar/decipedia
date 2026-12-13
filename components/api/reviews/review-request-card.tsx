'use client'

import type { ApiReviewRequest } from '@/lib/api-schemas'
import { dateLabel } from './article-review-page'

export function ReviewRequestCard({ request }: { request: ApiReviewRequest }) {
  return <article className="review-request-card">
    <header className="review-request-head">
      <div>
        <b>Revision {request.revisionNumber ?? '—'}</b>
        <span className="review-request-meta">
          {request.requester ? `Requested by @${request.requester.username}` : 'Community review'}
          {request.createdAt ? ` · ${dateLabel(request.createdAt)}` : ''}
        </span>
      </div>
      <span className={`review-status review-status-${request.status}`}>{request.status === 'open' ? 'Open' : request.status === 'closed' ? 'Closed' : 'Withdrawn'}</span>
    </header>
    {request.contentHash && <p className="review-hash">Content hash: <code>{request.contentHash.slice(0, 16)}…</code></p>}
    {request.reviews.length === 0
      ? <p className="review-empty">No reviews submitted yet.</p>
      : <ul className="review-list">{request.reviews.map((review) => <li key={review.id} className={`review-item review-${review.verdict}`}>
          <div className="review-item-head">
            <b>{review.reviewer ? `@${review.reviewer.username}` : 'Contributor'}</b>
            <span className="review-verdict">{review.verdict === 'approved' ? 'Approved' : review.verdict === 'changes_requested' ? 'Changes requested' : 'Rejected'}</span>
            {review.createdAt && <span className="review-request-meta">{dateLabel(review.createdAt)}</span>}
          </div>
          <p>{review.summary}</p>
        </li>)}</ul>}
  </article>
}
