import { createHash } from 'node:crypto'

// Review bundle commitment — decipedia-review-bundle/v1.
//
// When a proposal is merged, the realm records a SHA-256 commitment to the
// reviews that approved it. Anyone can recompute the digest from the public
// API (proposal + reviews) and compare it with the on-chain value.
//
// Canonical form (fixed key order, compact JSON, UTF-8, lowercase hex):
//   { version, articleSlug, baseContentHash, proposedContentHash, proposer,
//     reviews: [ { reviewer, verdict, bodySha256 } ... ],
//     contributors?: [ address ... ] }
// `contributors` lists the sorted wallet addresses of everyone credited on
// the proposal (collaborative workspaces). It is omitted entirely when empty
// so digests computed before co-author attribution existed stay identical.
// Reviews are sorted by reviewer address (UTF-16 code unit order) and carry a
// digest of the body text rather than the text itself. Timestamps are excluded
// so the digest depends only on who decided what, never on when.
export const REVIEW_BUNDLE_VERSION = 'decipedia-review-bundle/v1'

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function normalizeBody(body) {
  return String(body ?? '').replace(/\r\n?/g, '\n').normalize('NFC').trim()
}

export function canonicalReviewBundle({ articleSlug, baseContentHash, proposedContentHash, proposer, reviews, contributors }) {
  const entries = (Array.isArray(reviews) ? reviews : [])
    .map((review) => ({
      reviewer: String(review.reviewer).trim().toLowerCase(),
      verdict: String(review.verdict),
      bodySha256: sha256(normalizeBody(review.body)),
    }))
    .sort((a, b) => (a.reviewer < b.reviewer ? -1 : a.reviewer > b.reviewer ? 1 : 0))
  const bundle = {
    version: REVIEW_BUNDLE_VERSION,
    articleSlug: String(articleSlug),
    baseContentHash: String(baseContentHash ?? ''),
    proposedContentHash: String(proposedContentHash),
    proposer: String(proposer).trim().toLowerCase(),
    reviews: entries,
  }
  const credited = [...new Set((Array.isArray(contributors) ? contributors : []).map((address) => String(address).trim().toLowerCase()).filter(Boolean))].sort()
  if (credited.length) bundle.contributors = credited
  return bundle
}

export function hashReviewBundle(input) {
  return sha256(JSON.stringify(canonicalReviewBundle(input)))
}
