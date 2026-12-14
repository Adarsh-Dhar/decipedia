import {
  decideQualification,
  getQualification,
  isQualifiedReviewer,
  listPendingQualifications,
  listQualificationsForContributor,
  upsertQualificationRequest,
} from '../repositories/qualification-repository.mjs'
import { getContributorById, getContributorByOwnerAddress, getContributorByUsername } from '../repositories/contributor-repository.mjs'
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

  return {
    async request(ownerAddress, input = {}) {
      const contributor = await requireContributor(ownerAddress)
      const topic = await findTopicBySlugOrName(db, String(input.topic || '').trim())
      if (!topic) throw badRequest('The requested topic does not exist.')
      const note = String(input.note || '').trim()
      if (note.length > 500) throw badRequest('note must be 500 characters or fewer.')
      const existing = await getQualification(db, contributor.id, topic.id)
      if (existing?.status === 'approved') throw conflict('You are already a qualified reviewer for this topic.')
      const row = await upsertQualificationRequest(db, { contributorId: contributor.id, topicId: topic.id, note })
      if (!row) throw conflict('A qualification request already exists for this topic.')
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
      const target = UUID_PATTERN.test(String(contributorRef))
        ? await getContributorById(db, contributorRef)
        : await getContributorByUsername(db, String(contributorRef))
      if (!target) throw notFound('The requested contributor does not exist.')
      const status = input.status
      if (status !== 'approved' && status !== 'revoked') {
        throw badRequest('status must be approved or revoked.')
      }
      const topic = await findTopicBySlugOrName(db, String(input.topic || '').trim())
      if (!topic) throw badRequest('topic is required.')
      const qualification = await getQualification(db, target.id, topic.id)
      if (!qualification) throw notFound('No qualification request exists for this contributor and topic.')
      if (qualification.status !== 'pending') throw conflict('This qualification has already been decided.')
      // Decider must be an approved reviewer for the same topic.
      const allowed = await isQualifiedReviewer(db, contributor.id, topic.id)
      if (!allowed) {
        const minScore = Number(process.env.QUALIFICATION_DECIDER_MIN_REPUTATION) || 0
        if (minScore > 0) {
          const stats = await getContributorById(db, contributor.id)
          if ((Number(stats?.reputationScore) || 0) < minScore) {
            throw forbidden(`A reputation score of ${minScore} is required to decide qualifications.`)
          }
        } else {
          throw forbidden('Only an approved reviewer for this topic can decide qualifications.')
        }
      }
      const decided = await decideQualification(db, {
        contributorId: target.id, topicId: topic.id, status, decidedById: contributor.id,
      })
      if (!decided) throw conflict('This qualification has already been decided.')
      return { qualification: { contributorId: target.id, topic: { name: topic.name, slug: topic.slug }, status } }
    },

    async pending({ limit = 100 } = {}) {
      const rows = await listPendingQualifications(db, { limit })
      return { items: rows.map(toQualification) }
    },
  }
}
