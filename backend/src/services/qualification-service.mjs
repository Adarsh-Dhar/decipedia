import {
  decideQualification,
  getQualification,
  insertQualificationEvent,
  isQualifiedReviewer,
  listQualificationEvents,
  listApprovedReviewersForTopic,
  listApprovedTopicIdsForContributor,
  listPendingQualifications,
  listQualificationsForContributor,
  revokeAllQualificationsForContributor,
  upsertQualificationRequest,
} from '../repositories/qualification-repository.mjs'
import { getContributorById, getContributorByOwnerAddress, getContributorByUsername, normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import { findTopicBySlugOrName } from '../repositories/topic-repository.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function toQualification(row) {
  return {
    contributorId: row.contributorId,
    topicId: row.topicId,
    topic: row.topicName ? { name: row.topicName, slug: row.topicSlug } : null,
    status: row.status,
    note: row.note || null,
    decidedBy: row.decidedByUsername ? { username: row.decidedByUsername, name: row.decidedByName } : null,
    createdAt: iso(row.createdAt),
    decidedAt: iso(row.decidedAt),
    contributor: row.username ? { username: row.username, name: row.name } : undefined,
  }
}

export function createQualificationService(db) {
  async function requireContributor(ownerAddress) {
    const contributor = await getContributorByOwnerAddress(db, ownerAddress)
    if (!contributor) throw badRequest('Link a contributor profile before requesting reviewer qualifications.')
    return contributor
  }

  function isModerator(ownerAddress) {
    const wallet = normalizeWalletAddress(ownerAddress)
    const moderators = new Set((process.env.REVIEW_MODERATOR_ADDRESSES || '').split(',').map((v) => normalizeWalletAddress(v)).filter(Boolean))
    return moderators.has(wallet)
  }

  async function resolveContributorRef(contributorRef) {
    const ref = String(contributorRef || '').trim()
    const target = UUID_PATTERN.test(ref)
      ? await getContributorById(db, ref)
      : await getContributorByUsername(db, ref)
    if (!target) throw notFound('The requested contributor does not exist.')
    return target
  }

  return {
    async request(ownerAddress, input = {}) {
      const contributor = await requireContributor(ownerAddress)
      const topic = await findTopicBySlugOrName(db, String(input.topic || '').trim())
      if (!topic) throw badRequest('The requested topic does not exist.')
      const note = String(input.note || '').trim()
      if (note.length > 500) throw badRequest('note must be 500 characters or fewer.')
      const existing = await getQualification(db, contributor.id, topic.id)
      if (existing?.status === 'approved') throw conflict('You are already a qualified reviewer for this topic.')
      const row = await db.withTransaction(async (tx) => {
        const inserted = await upsertQualificationRequest(tx, { contributorId: contributor.id, topicId: topic.id, note })
        if (!inserted) throw conflict('A qualification request already exists for this topic.')
        await insertQualificationEvent(tx, {
          contributorId: contributor.id, topicId: topic.id,
          fromStatus: existing?.status || null, toStatus: 'pending',
          actorContributorId: contributor.id,
        })
        return inserted
      })
      return { qualification: { topic: { name: topic.name, slug: topic.slug }, status: row.status } }
    },

    async mine(ownerAddress) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const rows = await listQualificationsForContributor(db, contributor.id)
      return { items: rows.map(toQualification) }
    },

    // Moderation-side: qualified reviewers decide pending requests for their
    // own topics; topic has no steward concept, so any approved reviewer of
    // the same topic (or a reputation floor) may decide.
    async decide(ownerAddress, contributorRef, input = {}) {
      const contributor = await requireContributor(ownerAddress)
      const target = await resolveContributorRef(contributorRef)
      if (contributor.id === target.id) {
        throw forbidden('You cannot decide your own reviewer qualification.')
      }
      const status = input.status
      if (status !== 'approved' && status !== 'rejected' && status !== 'revoked') {
        throw badRequest('status must be approved, rejected or revoked.')
      }
      const topic = await findTopicBySlugOrName(db, String(input.topic || '').trim())
      if (!topic) throw badRequest('topic is required.')
      const qualification = await getQualification(db, target.id, topic.id)
      if (!qualification) throw notFound('No qualification request exists for this contributor and topic.')
      if (qualification.status !== 'pending' && !(status === 'revoked' && qualification.status === 'approved')) {
        throw conflict('This qualification has already been decided.')
      }
      const reason = String(input.reason || '').trim().normalize('NFC')
      if (reason.length < 3 || reason.length > 500) {
        throw badRequest('reason is required (3-500 characters) for every qualification decision.')
      }
      // Decider must be an editorial moderator or an approved reviewer for
      // the same topic. Reputation is never a substitute for qualification.
      // Revoking an already-approved qualification is moderator-only so peer
      // reviewers cannot strip each other's credentials.
      const revokingApproved = status === 'revoked' && qualification.status === 'approved'
      const moderator = isModerator(ownerAddress)
      if (revokingApproved && !moderator) {
        throw forbidden('Only an editorial moderator can revoke an approved qualification.')
      }
      const allowed = moderator || await isQualifiedReviewer(db, contributor.id, topic.id)
      if (!allowed) {
        throw forbidden('Only an editorial moderator or an approved reviewer for this topic can decide qualifications.')
      }
      // The status update and its audit event commit atomically: a failed
      // event insert rolls back the decision too.
      const decided = await db.withTransaction(async (tx) => {
        const row = await decideQualification(tx, {
          contributorId: target.id, topicId: topic.id, status, decidedById: contributor.id,
        })
        if (!row) return null
        await insertQualificationEvent(tx, {
          contributorId: target.id, topicId: topic.id,
          fromStatus: qualification.status, toStatus: status,
          actorContributorId: contributor.id, reason,
        })
        return row
      })
      if (!decided) throw conflict('This qualification has already been decided.')
      return { qualification: { contributorId: target.id, topic: { name: topic.name, slug: topic.slug }, status } }
    },

    // Pending requests are scoped to what the caller may decide: moderators
    // see everything, approved reviewers see requests for their qualified
    // topics, and ordinary contributors see nothing.
    async pending(ownerAddress, { limit = 100 } = {}) {
      if (isModerator(ownerAddress)) {
        const rows = await listPendingQualifications(db, { limit })
        return { items: rows.map(toQualification) }
      }
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const topicIds = await listApprovedTopicIdsForContributor(db, contributor.id)
      if (topicIds.length === 0) return { items: [] }
      const rows = await listPendingQualifications(db, { limit, topicIds })
      return { items: rows.map(toQualification) }
    },

    // Append-only decision history for the caller's own qualifications, or
    // for a contributor ref when the caller is a moderator.
    async history(ownerAddress, contributorRef) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile first.')
      let targetId = contributor.id
      if (contributorRef) {
        if (!isModerator(ownerAddress)) {
          throw forbidden('Only an editorial moderator can view another contributor\'s qualification history.')
        }
        targetId = (await resolveContributorRef(contributorRef)).id
      }
      const rows = await listQualificationEvents(db, { contributorId: targetId })
      return {
        items: rows.map((row) => ({
          id: row.id,
          contributorId: row.contributorId,
          topic: row.topicName ? { name: row.topicName, slug: row.topicSlug } : null,
          fromStatus: row.fromStatus,
          toStatus: row.toStatus,
          actor: row.actorUsername ? { username: row.actorUsername, name: row.actorName } : null,
          reason: row.reason || null,
          createdAt: iso(row.createdAt),
        })),
      }
    },

    // Topic-specific reviewer management: approved reviewers for a topic,
    // visible to moderators and fellow reviewers of that topic.
    async reviewersForTopic(ownerAddress, topicRef) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw forbidden('Link a contributor profile first.')
      const topic = await findTopicBySlugOrName(db, String(topicRef || '').trim())
      if (!topic) throw notFound('The requested topic does not exist.')
      const moderator = isModerator(ownerAddress)
      const fellow = moderator || await isQualifiedReviewer(db, contributor.id, topic.id)
      if (!fellow) throw forbidden('Only reviewers qualified for this topic can view its reviewer roster.')
      const rows = await listApprovedReviewersForTopic(db, topic.id)
      return {
        topic: { name: topic.name, slug: topic.slug },
        items: rows.map((row) => ({
          contributorId: row.contributorId,
          username: row.username,
          name: row.name,
          reputationScore: Number(row.reputationScore) || 0,
          approvedAt: iso(row.decidedAt),
        })),
      }
    },

    // Suspension: revoke every pending/approved qualification for a
    // contributor. Moderator-only — the first reviewers can only be removed
    // by an editorial moderator.
    async revokeAll(ownerAddress, contributorRef, input = {}) {
      if (!isModerator(ownerAddress)) {
        throw forbidden('Only an editorial moderator can revoke all reviewer qualifications.')
      }
      const moderator = await requireContributor(ownerAddress)
      const target = await resolveContributorRef(contributorRef)
      const reason = String(input.reason || '').trim().normalize('NFC')
      if (reason.length < 3 || reason.length > 500) {
        throw badRequest('reason is required (3-500 characters) when revoking qualifications.')
      }
      const prior = await listQualificationsForContributor(db, target.id)
      const priorStatus = new Map(prior.map((row) => [row.topicId, row.status]))
      // Bulk revocation and every audit event commit in one transaction.
      const rows = await db.withTransaction(async (tx) => {
        const revoked = await revokeAllQualificationsForContributor(tx, target.id, moderator.id)
        for (const row of revoked) {
          await insertQualificationEvent(tx, {
            contributorId: target.id, topicId: row.topicId,
            fromStatus: priorStatus.get(row.topicId) || null, toStatus: 'revoked',
            actorContributorId: moderator.id, reason,
          })
        }
        return revoked
      })
      return { revoked: rows.length, qualifications: rows.map((row) => ({ contributorId: row.contributorId, topicId: row.topicId, status: row.status })) }
    },
  }
}
