// Pure review policy: decides a proposal's status from its current reviews.
// Verdict vocabulary matches content.article_reviews:
//   approved | changes_requested | rejected
//
//   reviews:           [{ reviewerId, verdict, isOwner }]  (one current verdict per reviewer)
//   approvalsRequired: approvals needed from non-owner reviewers
//
// Rules, in order:
//   1. An owner rejection, or `approvalsRequired` rejections, rejects the proposal.
//   2. An owner approval approves it (the owner is the final authority and may
//      override outstanding change requests).
//   3. Otherwise it is approved when approvals >= approvalsRequired AND nobody
//      currently requests changes. A reviewer clears a request by submitting a
//      new verdict.
//   4. Everything else stays open.
export function evaluateProposal({ reviews, approvalsRequired = 2 }) {
  const required = Math.max(1, Number(approvalsRequired) || 1)
  const list = Array.isArray(reviews) ? reviews : []
  const count = (verdict) => list.filter((review) => review.verdict === verdict).length
  const approvals = count('approved')
  const changeRequests = count('changes_requested')
  const rejections = count('rejected')
  const ownerApproved = list.some((review) => review.isOwner && review.verdict === 'approved')
  const ownerRejected = list.some((review) => review.isOwner && review.verdict === 'rejected')

  let status = 'open'
  if (ownerRejected || rejections >= required) status = 'rejected'
  else if (ownerApproved) status = 'approved'
  else if (approvals >= required && changeRequests === 0) status = 'approved'

  return { status, approvals, changeRequests, rejections, required }
}
