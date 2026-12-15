import {
  REPUTATION_EVENT_TYPES,
  REPUTATION_POINTS,
  getReputationBreakdown,
  insertReputationEvent,
} from '../repositories/reputation-repository.mjs'

// Safe reputation recording: validates the event, enforces the no-self-award
// rule, and never throws — reputation must never break the editorial action
// that triggered it.
export async function recordReputationEvent(db, {
  contributorId,
  eventType,
  topicId = null,
  articleId = null,
  actorContributorId = null,
  idempotencyKey = null,
  detail = {},
} = {}) {
  try {
    if (!contributorId || !REPUTATION_EVENT_TYPES.has(eventType)) return null
    // Self-awarding is never allowed: the actor credited must differ from
    // the contributor who performed the triggering action when an actor is
    // known (e.g. a reviewer cannot farm points on their own review).
    if (actorContributorId && String(actorContributorId) === String(contributorId)) return null
    const points = REPUTATION_POINTS[eventType]
    if (!points) return null
    const key = typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? idempotencyKey.trim().slice(0, 300)
      : null
    return await insertReputationEvent(db, {
      contributorId, topicId, articleId, eventType, points, actorContributorId,
      idempotencyKey: key, detail,
    })
  } catch {
    return null
  }
}

export function createReputationService(db) {
  return {
    async breakdown(contributorId) {
      return getReputationBreakdown(db, contributorId)
    },
    record: recordReputationEvent,
  }
}
