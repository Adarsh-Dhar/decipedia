import {
  countClaimsForArticle,
  deleteClaim,
  findOpenDisputeForClaim,
  getClaim,
  getClaimForUpdate,
  insertClaim,
  insertClaimStatusEvent,
  listClaimStatusEvents,
  listClaimsForArticle,
  listClaimsForContributor,
  listClaimsForRevision,
  setClaimStatus,
} from '../repositories/claim-repository.mjs'
import { insertDispute } from '../repositories/dispute-repository.mjs'
import {
  getClaimSource,
  getLiveAssessmentByAssessor,
  getLiveQualityAssessmentByAssessor,
  insertClaimSourceAssessment,
  insertClaimSources,
  insertSourceQualityAssessment,
  listAssessmentsForClaims,
  listChecksForRevisionUrls,
  listClaimSourcesForClaims,
  listQualityAssessmentsForClaims,
} from '../repositories/claim-source-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById, getRevisionByNumber } from '../repositories/revision-repository.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import { getContributorByOwnerAddress, normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import { isEditorialModerator, requireModeratorOrQualifiedReviewer, topicQualificationEnforced } from './reviewer-policy.mjs'
import { recordReputationEvent } from './reputation-service.mjs'
import { badRequest, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CLAIM_STATUSES = new Set(['active', 'disputed', 'verified', 'retracted'])
const DECISION_STATUSES = new Set(['active', 'verified', 'disputed', 'retracted'])

// The only legal claim-status transitions. Retracted claims may be reopened
// to 'active' by an authorized reviewer or moderator with a mandatory
// explanation; every other self-transition is rejected.
const CLAIM_TRANSITIONS = {
  active: ['verified', 'disputed', 'retracted'],
  verified: ['active', 'disputed', 'retracted'],
  disputed: ['active', 'verified', 'retracted'],
  retracted: ['active'],
}

const ASSESSMENT_VERDICTS = new Set([
  'supports', 'partially_supports', 'contradicts', 'not_relevant', 'quality_concern',
])

// Source-quality dimensions: independent of claim support. Each accepts
// 'unknown'; an assessment must set at least one dimension to a real value.
const QUALITY_DIMENSIONS = {
  authority: new Set(['high', 'medium', 'low', 'unknown']),
  sourceKind: new Set(['primary', 'secondary', 'tertiary', 'unknown']),
  peerReviewed: new Set(['yes', 'no', 'unknown']),
  methodology: new Set(['rigorous', 'adequate', 'weak', 'unknown']),
}

function toSource(row, availability = null, assessments = [], qualityAssessments = []) {
  return {
    id: row.id,
    claimId: row.claimId,
    revisionId: row.revisionId,
    referenceUrl: row.referenceUrl,
    sourceType: row.sourceType,
    availability,
    createdBy: row.createdByUsername ? { username: row.createdByUsername, name: row.createdByName } : null,
    createdAt: iso(row.createdAt),
    assessments: assessments.map(toAssessment),
    qualityAssessments: qualityAssessments.map(toQualityAssessment),
  }
}

function toQualityAssessment(row) {
  return {
    id: row.id,
    claimSourceId: row.claimSourceId,
    claimId: row.claimId,
    authority: row.authority || 'unknown',
    sourceKind: row.sourceKind || 'unknown',
    peerReviewed: row.peerReviewed || 'unknown',
    methodology: row.methodology || 'unknown',
    rationale: row.rationale || null,
    assessor: row.assessorUsername ? { username: row.assessorUsername, name: row.assessorName } : null,
    createdAt: iso(row.createdAt),
    supersededAt: iso(row.supersededAt),
  }
}

function toAssessment(row) {
  return {
    id: row.id,
    claimSourceId: row.claimSourceId,
    claimId: row.claimId,
    verdict: row.verdict,
    rationale: row.rationale || null,
    assessor: row.assessorUsername ? { username: row.assessorUsername, name: row.assessorName } : null,
    createdAt: iso(row.createdAt),
    supersededAt: iso(row.supersededAt),
  }
}

function assertTransition(fromStatus, toStatus) {
  if (fromStatus === toStatus) throw badRequest(`This claim is already ${toStatus}.`)
  if (!(CLAIM_TRANSITIONS[fromStatus] || []).includes(toStatus)) {
    throw badRequest(`A claim cannot move from '${fromStatus}' to '${toStatus}'.`)
  }
}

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

      // Claim row, its claim_sources mappings and the read-back commit in
      // one transaction: a failed source insert rolls back the claim too,
      // so no claim can persist without its source relationships.
      const row = await db.withTransaction(async (tx) => {
        const id = await insertClaim(tx, {
          articleId: article.id,
          revisionId: revision.id,
          claimText,
          referenceIndex,
          evidenceUrls,
          createdById: contributor.id,
        })
        // Mirror the claim's references into claim_sources so reviewers can
        // assess each source individually.
        const sourceRows = []
        if (referenceIndex !== null && referenceUrls[referenceIndex]) {
          sourceRows.push({
            claimId: id, revisionId: revision.id,
            referenceUrl: referenceUrls[referenceIndex], sourceType: 'reference',
            createdById: contributor.id,
          })
        }
        for (const url of evidenceUrls) {
          sourceRows.push({
            claimId: id, revisionId: revision.id,
            referenceUrl: url, sourceType: 'evidence',
            createdById: contributor.id,
          })
        }
        if (sourceRows.length) await insertClaimSources(tx, sourceRows)
        const created = await getClaim(tx, id)
        if (!created) throw badRequest('The claim could not be created.')
        return created
      })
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
      if (!removed) throw notFound('The requested claim does not exist, is not yours, or has recorded review decisions.')
      return { id: claimId, removed: true }
    },

    // Public: one claim plus its immutable status history.
    async get(slug, claimId) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (!UUID_PATTERN.test(String(claimId))) throw notFound('The requested claim does not exist.')
      const row = await getClaim(db, claimId)
      if (!row || row.articleId !== article.id || row.deletedAt) throw notFound('The requested claim does not exist.')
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
    // recorded immutably, can never be cast by the claim's author, and —
    // together with any dispute it opens — commits in a single transaction.
    async decide(ownerAddress, rawClaimId, input = {}) {
      if (!UUID_PATTERN.test(String(rawClaimId))) throw notFound('The requested claim does not exist.')
      const claim = await getClaim(db, rawClaimId)
      if (!claim || claim.deletedAt) throw notFound('The requested claim does not exist.')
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

      // Authorization: the article owner, an editorial moderator, or a
      // contributor holding an approved reviewer qualification for the
      // revision's topic. REVIEW_REQUIRE_TOPIC_QUALIFICATION=0 relaxes the
      // topic gate; it defaults to enforced so claim decisions stay
      // reviewer-gated. Reputation is never a substitute for qualification.
      const publisherWallet = await getArticlePublisherWallet(db, article.slug, article.id)
      const callerWallet = normalizeWalletAddress(ownerAddress)
      const isOwner = Boolean(callerWallet && callerWallet === normalizeWalletAddress(publisherWallet))
      const revision = await getRevisionById(db, article.id, claim.revisionId)
      const topicId = revision?.topicId || null
      const moderator = isEditorialModerator(ownerAddress)
      if (!isOwner && !moderator && topicQualificationEnforced()) {
        await requireModeratorOrQualifiedReviewer(db, ownerAddress, contributor.id, topicId)
      }

      const fromStatus = claim.status
      assertTransition(fromStatus, status)
      // Reopening a retracted claim is restricted to reviewers/moderators —
      // the article owner alone cannot resurrect a retracted claim.
      if (fromStatus === 'retracted' && status === 'active' && !moderator) {
        await requireModeratorOrQualifiedReviewer(db, ownerAddress, contributor.id, topicId)
      }

      let disputeId = null
      const eventId = await db.withTransaction(async (tx) => {
        const locked = await getClaimForUpdate(tx, claim.id)
        if (!locked || locked.deletedAt) throw notFound('The requested claim does not exist.')
        assertTransition(locked.status, status)
        const updated = await setClaimStatus(tx, { id: locked.id, status })
        if (!updated) throw badRequest(`This claim is already ${status}.`)
        const id = await insertClaimStatusEvent(tx, {
          claimId: locked.id,
          fromStatus: locked.status,
          toStatus: status,
          reason,
          evidenceUrls,
          actorId: contributor.id,
          actorUsername: contributor.username || null,
          actorName: contributor.name || null,
          source: 'reviewer',
        })

        // Dispute synchronization inside the same transaction: marking a
        // claim disputed opens a claim dispute (deduplicated per
        // revision+claim text); failures roll back the status change too.
        if (status === 'disputed') {
          const open = await findOpenDisputeForClaim(tx, { revisionId: locked.revisionId, claimText: locked.claimText })
          if (!open) {
            disputeId = await insertDispute(tx, {
              articleId: article.id,
              revisionId: locked.revisionId,
              reporterId: contributor.id,
              claimText: locked.claimText,
              claimId: locked.id,
              reason: `Claim disputed by reviewer: ${reason}`,
              evidenceUrls,
            })
          }
        }
        return id
      })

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

    // Public: a claim's linked sources with availability checks and the
    // latest support assessments. Availability (does the URL resolve) is
    // reported separately from support (does it establish the claim).
    async listSources(slug, rawClaimId) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (!UUID_PATTERN.test(String(rawClaimId))) throw notFound('The requested claim does not exist.')
      const claim = await getClaim(db, rawClaimId)
      if (!claim || claim.articleId !== article.id || claim.deletedAt) {
        throw notFound('The requested claim does not exist.')
      }
      const sources = await listClaimSourcesForClaims(db, [claim.id])
      const assessments = await listAssessmentsForClaims(db, [claim.id])
      const qualityAssessments = await listQualityAssessmentsForClaims(db, [claim.id])
      const checks = await listChecksForRevisionUrls(db, claim.revisionId, sources.map((s) => s.referenceUrl))
      const checkByUrl = new Map(checks.map((c) => [c.url, c]))
      const assessmentsBySource = new Map()
      for (const assessment of assessments) {
        const list = assessmentsBySource.get(assessment.claimSourceId) || []
        list.push(assessment)
        assessmentsBySource.set(assessment.claimSourceId, list)
      }
      const qualityBySource = new Map()
      for (const assessment of qualityAssessments) {
        const list = qualityBySource.get(assessment.claimSourceId) || []
        list.push(assessment)
        qualityBySource.set(assessment.claimSourceId, list)
      }
      const revision = await getRevisionById(db, article.id, claim.revisionId)
      const referenceUrls = revision?.referenceUrls || article.referenceUrls || []
      return {
        claim: toClaim(claim, referenceUrls),
        sources: sources.map((source) => {
          const check = checkByUrl.get(source.referenceUrl)
          return toSource(source, check ? {
            status: check.status,
            httpStatus: check.httpStatus ?? null,
            checkedAt: iso(check.checkedAt),
          } : null, assessmentsBySource.get(source.id) || [], qualityBySource.get(source.id) || [])
        }),
      }
    },

    // Public: complete assessment history for a claim's sources.
    async assessmentHistory(slug, rawClaimId) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (!UUID_PATTERN.test(String(rawClaimId))) throw notFound('The requested claim does not exist.')
      const claim = await getClaim(db, rawClaimId)
      if (!claim || claim.articleId !== article.id || claim.deletedAt) {
        throw notFound('The requested claim does not exist.')
      }
      const assessments = await listAssessmentsForClaims(db, [claim.id])
      return { claimId: claim.id, items: assessments.map(toAssessment) }
    },

    // Authenticated: a qualified reviewer or moderator records whether a
    // claim source supports the claim. Reviewers cannot assess sources on
    // claims they recorded; a repeat assessment supersedes (never deletes)
    // the assessor's previous verdict.
    async assessSource(ownerAddress, rawClaimId, input = {}) {
      if (!UUID_PATTERN.test(String(rawClaimId))) throw notFound('The requested claim does not exist.')
      const claim = await getClaim(db, rawClaimId)
      if (!claim || claim.deletedAt) throw notFound('The requested claim does not exist.')
      const article = await getArticleBySlug(db, claim.articleSlug)
      if (!article) throw notFound('The requested article does not exist.')

      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before assessing sources.')
      if (claim.createdById && contributor.id === claim.createdById) {
        throw forbidden('You cannot assess sources for a claim you recorded.')
      }

      const claimSourceId = String(input.claimSourceId || '')
      if (!UUID_PATTERN.test(claimSourceId)) throw badRequest('claimSourceId must be a UUID.')
      const source = await getClaimSource(db, claimSourceId)
      if (!source || source.claimId !== claim.id) {
        throw notFound('The requested claim source does not exist.')
      }

      const verdict = String(input.verdict || '')
      if (!ASSESSMENT_VERDICTS.has(verdict)) {
        throw badRequest(`verdict must be one of: ${[...ASSESSMENT_VERDICTS].join(', ')}.`)
      }
      const rationale = String(input.rationale || '').trim().normalize('NFC')
      if (rationale.length < 10 || rationale.length > 2000) {
        throw badRequest('rationale is required and must be 10-2000 characters.')
      }

      const revision = await getRevisionById(db, article.id, claim.revisionId)
      const topicId = revision?.topicId || null
      await requireModeratorOrQualifiedReviewer(db, ownerAddress, contributor.id, topicId)

      // The assessment insert (which supersedes any previous live verdict)
      // and the reputation credit commit together. Reputation is only
      // awarded for the assessor's FIRST live assessment of a source —
      // repeat assessments update the verdict but cannot farm points, and
      // the idempotency key makes retries safe as well.
      const assessmentId = await db.withTransaction(async (tx) => {
        const prior = await getLiveAssessmentByAssessor(tx, source.id, contributor.id)
        const id = await insertClaimSourceAssessment(tx, {
          claimSourceId: source.id,
          claimId: claim.id,
          assessorId: contributor.id,
          verdict,
          rationale,
        })
        if (!prior) {
          await recordReputationEvent(tx, {
            contributorId: contributor.id,
            eventType: 'source_assessment',
            topicId,
            articleId: article.id,
            idempotencyKey: `source_assessment:${source.id}:${contributor.id}`,
            detail: { claimId: claim.id, claimSourceId: source.id, verdict },
          })
        }
        return id
      })
      return {
        assessment: {
          id: assessmentId,
          claimSourceId: source.id,
          claimId: claim.id,
          verdict,
          rationale,
          assessor: { username: contributor.username, name: contributor.name },
          createdAt: iso(new Date()),
          supersededAt: null,
        },
      }
    },

    // Authenticated: a qualified reviewer or moderator records an
    // independent source-quality assessment — authority, primary vs
    // secondary material, peer-review status and methodological quality.
    // This is deliberately separate from the support verdict: a reliable
    // source can still contradict a claim, and a weak source can still
    // support one. Same reviewer rules and history-preserving supersede
    // semantics as support assessments.
    async assessSourceQuality(ownerAddress, rawClaimId, input = {}) {
      if (!UUID_PATTERN.test(String(rawClaimId))) throw notFound('The requested claim does not exist.')
      const claim = await getClaim(db, rawClaimId)
      if (!claim || claim.deletedAt) throw notFound('The requested claim does not exist.')
      const article = await getArticleBySlug(db, claim.articleSlug)
      if (!article) throw notFound('The requested article does not exist.')

      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before assessing sources.')
      if (claim.createdById && contributor.id === claim.createdById) {
        throw forbidden('You cannot assess sources for a claim you recorded.')
      }

      const claimSourceId = String(input.claimSourceId || '')
      if (!UUID_PATTERN.test(claimSourceId)) throw badRequest('claimSourceId must be a UUID.')
      const source = await getClaimSource(db, claimSourceId)
      if (!source || source.claimId !== claim.id) {
        throw notFound('The requested claim source does not exist.')
      }

      const dimensions = {}
      let assessed = 0
      for (const [field, allowed] of Object.entries(QUALITY_DIMENSIONS)) {
        const value = String(input[field] ?? 'unknown').trim().toLowerCase() || 'unknown'
        if (!allowed.has(value)) {
          throw badRequest(`${field} must be one of: ${[...allowed].join(', ')}.`)
        }
        dimensions[field] = value
        if (value !== 'unknown') assessed += 1
      }
      if (!assessed) {
        throw badRequest('At least one quality dimension must be set to a real value (not \'unknown\').')
      }
      const rationale = String(input.rationale || '').trim().normalize('NFC')
      if (rationale.length < 10 || rationale.length > 2000) {
        throw badRequest('rationale is required and must be 10-2000 characters.')
      }

      const revision = await getRevisionById(db, article.id, claim.revisionId)
      const topicId = revision?.topicId || null
      await requireModeratorOrQualifiedReviewer(db, ownerAddress, contributor.id, topicId)

      // The quality insert (which supersedes any previous live assessment)
      // and the reputation credit commit together. Reputation is only
      // awarded for the assessor's FIRST live assessment of a source of any
      // kind — a support verdict and a quality verdict on the same source
      // cannot both farm points.
      const assessmentId = await db.withTransaction(async (tx) => {
        const priorQuality = await getLiveQualityAssessmentByAssessor(tx, source.id, contributor.id)
        const priorSupport = await getLiveAssessmentByAssessor(tx, source.id, contributor.id)
        const id = await insertSourceQualityAssessment(tx, {
          claimSourceId: source.id,
          claimId: claim.id,
          assessorId: contributor.id,
          ...dimensions,
          rationale,
        })
        if (!priorQuality && !priorSupport) {
          await recordReputationEvent(tx, {
            contributorId: contributor.id,
            eventType: 'source_assessment',
            topicId,
            articleId: article.id,
            idempotencyKey: `source_quality:${source.id}:${contributor.id}`,
            detail: { claimId: claim.id, claimSourceId: source.id, kind: 'quality', ...dimensions },
          })
        }
        return id
      })
      return {
        assessment: {
          id: assessmentId,
          claimSourceId: source.id,
          claimId: claim.id,
          ...dimensions,
          rationale,
          assessor: { username: contributor.username, name: contributor.name },
          createdAt: iso(new Date()),
          supersededAt: null,
        },
      }
    },

    // Internal: apply a claim status change on behalf of the dispute
    // workflow, inside the caller's transaction. Validates the transition
    // map and records an immutable event with source='dispute'.
    async syncFromDispute(db2, { claimId, status, reason, actorId, actorUsername, actorName }) {
      const claim = await getClaimForUpdate(db2, claimId)
      if (!claim || claim.deletedAt || claim.status === status) return null
      assertTransition(claim.status, status)
      await setClaimStatus(db2, { id: claimId, status })
      const eventId = await insertClaimStatusEvent(db2, {
        claimId,
        fromStatus: claim.status,
        toStatus: status,
        reason,
        actorId: actorId || null,
        actorUsername: actorUsername || null,
        actorName: actorName || null,
        source: 'dispute',
      })
      return { claimId, fromStatus: claim.status, toStatus: status, eventId }
    },
  }
}
