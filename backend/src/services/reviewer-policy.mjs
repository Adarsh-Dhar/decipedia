// Shared reviewer-eligibility policy. Every subject-specific editorial
// decision (article reviews, claim decisions, proposal reviews, source
// assessments) must go through these helpers so the rules cannot drift
// between services.
//
// Rules:
//   - Editorial moderators (REVIEW_MODERATOR_ADDRESSES) may always decide.
//   - Otherwise the contributor needs an approved reviewer qualification for
//     the decision's topic.
//   - REVIEW_REQUIRE_TOPIC_QUALIFICATION=0 disables topic enforcement
//     entirely (operators may relax it, but it defaults to enforced).
//   - A high reputation score is never a substitute for qualification.

import { isQualifiedReviewer } from '../repositories/qualification-repository.mjs'
import { normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import { forbidden } from '../http.mjs'

export function editorialModerators() {
  return new Set(
    (process.env.REVIEW_MODERATOR_ADDRESSES || '')
      .split(',')
      .map((value) => normalizeWalletAddress(value))
      .filter(Boolean),
  )
}

export function isEditorialModerator(ownerAddress) {
  const wallet = normalizeWalletAddress(ownerAddress)
  return Boolean(wallet) && editorialModerators().has(wallet)
}

export function topicQualificationEnforced() {
  return process.env.REVIEW_REQUIRE_TOPIC_QUALIFICATION !== '0'
}

// True when the contributor may cast subject-matter decisions for topicId.
// A missing topic id means the subject cannot be determined; callers that
// require a topic should reject before reaching this helper.
export async function canReviewTopic(db, contributorId, topicId) {
  if (!topicId) return true
  if (!topicQualificationEnforced()) return true
  return isQualifiedReviewer(db, contributorId, topicId)
}

export async function requireQualifiedReviewer(db, contributorId, topicId) {
  if (!(await canReviewTopic(db, contributorId, topicId))) {
    throw forbidden('An approved reviewer qualification for this subject\'s topic is required.')
  }
}

// Moderators always pass; everyone else needs the topic qualification.
export async function requireModeratorOrQualifiedReviewer(db, ownerAddress, contributorId, topicId) {
  if (isEditorialModerator(ownerAddress)) return
  await requireQualifiedReviewer(db, contributorId, topicId)
}
