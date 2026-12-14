import {
  countClaimsForArticle,
  deleteClaim,
  findOpenDisputeForClaim,
  getClaim,
  insertClaim,
  insertClaimStatusEvent,
  listClaimStatusEvents,
  listClaimsForArticle,
  listClaimsForContributor,
  listClaimsForRevision,
  setClaimStatus,
} from '../repositories/claim-repository.mjs'
import { insertDispute } from '../repositories/dispute-repository.mjs'
import { isQualifiedReviewer } from '../repositories/qualification-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById, getRevisionByNumber } from '../repositories/revision-repository.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import { getContributorByOwnerAddress, normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import { badRequest, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CLAIM_STATUSES = new Set(['active', 'disputed', 'verified', 'retracted'])
const DECISION_STATUSES = new Set(['active', 'verified', 'disputed', 'retracted'])

function cleanText(value, field, max) {
  const text = String(value || '').trim().normalize('NFC')
  if (!text || text.length > max) throw badRequest(`${field} must be 1-${max} characters.`)
  return text
}

function cleanUrl(value) {
  const url = String(value || '').trim()
  if (!/^https?:\/\/\S+$/i.test(url) || url.length > 2000) {
    throw badRequest('evidence_urls must be http(s) URLs.')
  }
  return url
}

function toClaim(row, referenceUrls = []) {
  const referenceUrl = row.referenceIndex !== null && row.referenceIndex !== undefined
    ? referenceUrls[row.referenceIndex] || null
    : null
  return {
    id: row.id,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    revisionId: row.revisionId,
    revisionNumber: row.revisionNumber ?? null,
    claimText: row.claimText,
    referenceIndex: row.referenceIndex ?? null,
    referenceUrl,
    evidenceUrls: row.evidenceUrls || [],
    status: row.status,
    createdBy: row.createdByUsername ? { username: row.createdByUsername, name: row.createdByName } : null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

async function resolveRevision(db, article, input = {}) {
  if (input.revisionId) {
    if (!UUID_PATTERN.test(String(input.revisionId))) throw badRequest('revisionId must be a UUID.')
    const revision = await getRevisionById(db, article.id, input.revisionId)
    if (!revision) throw notFound('The requested revision does not exist.')
    return revision
  }
  if (input.revisionNumber !== undefined && input.revisionNumber !== null) {
    const number = Number(input.revisionNumber)
    if (!Number.isInteger(number) || number < 1) throw badRequest('revisionNumber must be a positive integer.')
    const revision = await getRevisionByNumber(db, article.id, number)
    if (!revision) throw notFound('The requested revision does not exist.')
    return revision
  }
  // Default: the article's current published revision.
  const revision = await getRevisionById(db, article.id, article.revisionId)
  if (!revision) throw badRequest('This article has no published revision.')
  return revision
}

export function createClaimService(db) {
  return {
    // Public: claims recorded against the article's revisions, with counts.
    async listForArticle(slug, { revision, status } = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (status && !CLAIM_STATUSES.has(status)) {
        throw badRequest(`status must be one of: ${[...CLAIM_STATUSES].join(', ')}.`)
      }
      let rows
      let referenceUrls = article.referenceUrls || []
      if (revision !== undefined && revision !== null && revision !== '') {
        const target = await resolveRevision(db, article, { revisionId: UUID_PATTERN.test(String(revision)) ? revision : undefined, revisionNumber: UUID_PATTERN.test(String(revision)) ? undefined : revision })
        rows = await listClaimsForRevision(db, target.id)
        referenceUrls = target.referenceUrls || []
        if (status) rows = rows.filter((row) => row.status === status)
      } else {
        rows = await listClaimsForArticle(db, article.id, { status })
      }
      const counts = await countClaimsForArticle(db, article.id)
      return {
        articleSlug: article.slug,
        currentRevisionId: article.revisionId,
        items: rows.map((row) => toClaim(row, referenceUrls)),
        counts,
      }
    },

    // Authenticated: record a claim on a revision (defaults to current).
    async create(ownerAddress, slug, input = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before recording claims.')

      const revision = await resolveRevision(db, article, input)
      const claimText = cleanText(input.claimText, 'claimText', 2000)

      const referenceUrls = revision.referenceUrls || []
      let referenceIndex = null
      if (input.referenceIndex !== undefined && input.referenceIndex !== null && input.referenceIndex !== '') {
        const index = Number(input.referenceIndex)
        if (!Number.isInteger(index) || index < 0 || index >= referenceUrls.length) {
          throw badRequest(`referenceIndex must be an integer between 0 and ${Math.max(referenceUrls.length - 1, 0)}.`)
        }
        referenceIndex = index
      }

      const evidenceUrls = Array.isArray(input.evidenceUrls)
        ? input.evidenceUrls.slice(0, 10).map(cleanUrl)
        : []

      const id = await insertClaim(db, {
        articleId: article.id,
        revisionId: revision.id,
        claimText,
        referenceIndex,
        evidenceUrls,
        createdById: contributor.id,
      })
      const row = await getClaim(db, id)
      return { claim: toClaim(row, referenceUrls) }
    },

    // Authenticated: claims the contributor recorded.
    async listMine(contributorId) {
      const rows = await listClaimsForContributor(db, contributorId)
      return { items: rows.map((row) => toClaim(row)) }
    },

    // Authenticated: the claim author removes their own claim.
    async remove(ownerAddress, claimId) {
      if (!UUID_PATTERN.test(String(claimId))) throw notFound('The requested claim does not exist.')
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before managing claims.')
      const removed = await deleteClaim(db, { id: claimId, contributorId: contributor.id })
      if (!removed) throw notFound('The requested claim does not exist or is not yours.')
      return { id: claimId, removed: true }
    },

    // Public: one claim plus its immutable status history.
    async get(slug, claimId) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (!UUID_PATTERN.test(String(claimId))) throw notFound('The requested claim does not exist.')
      const row = await getClaim(db, claimId)
      if (!row || row.articleId !== article.id) throw notFound('The requested claim does not exist.')
      const referenceUrls = row.referenceIndex !== null && row.referenceIndex !== undefined
        ? (await getRevisionById(db, article.id, row.revisionId))?.referenceUrls || article.referenceUrls || []
        : article.referenceUrls || []
      const events = await listClaimStatusEvents(db, row.id)
      return {
        claim: toClaim(row, referenceUrls),
        events: events.map((event) => ({
          id: event.id,
          fromStatus: event.fromStatus,
          toStatus: event.toStatus,
          reason: event.reason || null,
          evidenceUrls: event.evidenceUrls || [],
          source: event.source,
          actor: event.actorUsername ? { username: event.actorUsername, name: event.actorName } : null,
          createdAt: iso(event.createdAt),
        })),
      }
    },

    // Authenticated: reviewer decision on a claim — verify, dispute, retract
    // or reopen (back to active). Every decision requires a reason, is
    // recorded immutably, and can never be cast by the claim's author.
    async decide(ownerAddress, rawClaimId, input = {}) {
      if (!UUID_PATTERN.test(String(rawClaimId))) throw notFound('The requested claim does not exist.')
      const claim = await getClaim(db, rawClaimId)
      if (!claim) throw notFound('The requested claim does not exist.')
      const article = await getArticleBySlug(db, claim.articleSlug)
      if (!article) throw notFound('The requested article does not exist.')

      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before reviewing claims.')
      if (claim.createdById && contributor.id === claim.createdById) {
        throw forbidden('You cannot decide the status of a claim you recorded.')
      }

      const status = String(input.status || '')
      if (!DECISION_STATUSES.has(status)) {
        throw badRequest(`status must be one of: ${[...DECISION_STATUSES].join(', ')}.`)
      }
      const reason = String(input.reason || '').trim().normalize('NFC')
      if (reason.length < 3 || reason.length > 2000) {
        throw badRequest('reason must be 3-2000 characters and is required for every decision.')
      }
      const evidenceUrls = Array.isArray(input.evidenceUrls)
        ? input.evidenceUrls.slice(0, 10).map(cleanUrl)
        : []

      // Authorization: the article owner, an operator-listed moderator, or a
      // contributor holding an approved reviewer qualification for the
      // revision's topic may decide. REVIEW_REQUIRE_TOPIC_QUALIFICATION=0
      // relaxes the topic gate to any contributor profile; it defaults to
      // enforced so claim decisions stay reviewer-gated.
      const publisherWallet = await getArticlePublisherWallet(db, article.slug, article.id)
      const callerWallet = normalizeWalletAddress(ownerAddress)
      const isOwner = Boolean(callerWallet && callerWallet === normalizeWalletAddress(publisherWallet))
      const revision = await getRevisionById(db, article.id, claim.revisionId)
      const qualified = revision?.topicId ? await isQualifiedReviewer(db, contributor.id, revision.topicId) : false
      const moderators = new Set((process.env.REVIEW_MODERATOR_ADDRESSES || '').split(',').map((v) => normalizeWalletAddress(v)).filter(Boolean))
      const isModerator = moderators.has(callerWallet)
      const enforcement = process.env.REVIEW_REQUIRE_TOPIC_QUALIFICATION !== '0'
      if (!isOwner && !isModerator && !qualified && enforcement) {
        throw forbidden('Only the article owner, a topic-qualified reviewer or a moderator can decide claims.')
      }

      const fromStatus = claim.status
      if (fromStatus === status) throw badRequest(`This claim is already ${status}.`)
      const updated = await setClaimStatus(db, { id: claim.id, status })
      if (!updated) throw badRequest(`This claim is already ${status}.`)
      const eventId = await insertClaimStatusEvent(db, {
        claimId: claim.id,
        fromStatus,
        toStatus: status,
        reason,
        evidenceUrls,
        actorId: contributor.id,
        source: 'reviewer',
      })

      // Dispute synchronization: marking a claim disputed opens a claim
      // dispute for the article owner workflow (deduplicated per
      // revision+claim text); reopening or verifying does not close disputes
      // — only the owner resolving the dispute syncs back.
      let disputeId = null
      if (status === 'disputed') {
        const open = await findOpenDisputeForClaim(db, { revisionId: claim.revisionId, claimText: claim.claimText })
        if (!open) {
          disputeId = await insertDispute(db, {
            articleId: article.id,
            revisionId: claim.revisionId,
            reporterId: contributor.id,
            claimText: claim.claimText,
            claimId: claim.id,
            reason: `Claim disputed by reviewer: ${reason}`,
            evidenceUrls,
          }).catch(() => null)
        }
      }

      const fresh = await getClaim(db, claim.id)
      const referenceUrls = revision?.referenceUrls || article.referenceUrls || []
      return {
        claim: toClaim(fresh, referenceUrls),
        event: {
          id: eventId,
          fromStatus,
          toStatus: status,
          reason,
          evidenceUrls,
          source: 'reviewer',
          createdAt: iso(new Date()),
        },
        disputeId,
      }
    },

    // Internal: apply a claim status change on behalf of the dispute
    // workflow. Records an immutable event with source='dispute'.
    async syncFromDispute(db2, { claimId, status, reason, actorId }) {
      const claim = await getClaim(db2, claimId)
      if (!claim || claim.status === status) return null
      await setClaimStatus(db2, { id: claimId, status })
      const eventId = await insertClaimStatusEvent(db2, {
        claimId,
        fromStatus: claim.status,
        toStatus: status,
        reason,
        actorId: actorId || null,
        source: 'dispute',
      })
      return { claimId, fromStatus: claim.status, toStatus: status, eventId }
    },
  }
}
