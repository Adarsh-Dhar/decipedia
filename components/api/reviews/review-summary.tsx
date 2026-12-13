'use client'

import type { ApiReview } from '@/lib/api-schemas'

const VERDICT_LABELS: Record<ApiReview['verdict'], string> = {
  approved: 'Approved',
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
}

export function ReviewSummary({ summary }: { summary: { reviewCount: number; approved: number; changesRequested: number; rejected: number } }) {
  if (!summary.reviewCount) {
    return <p className="article-deck">No community reviews yet. Reviews evaluate the published revision without changing it or its blockchain verification status.</p>
  }
  return <div className="review-summary" role="status">
    <span><b>{summary.reviewCount}</b> {summary.reviewCount === 1 ? 'review' : 'reviews'}</span>
    <span className="review-count-approved"><b>{summary.approved}</b> approved</span>
    <span className="review-count-changes"><b>{summary.changesRequested}</b> changes requested</span>
    {summary.rejected > 0 && <span><b>{summary.rejected}</b> rejected</span>}
  </div>
}
