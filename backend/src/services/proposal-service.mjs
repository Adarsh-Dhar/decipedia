import { badRequest, conflict, forbidden, notFound, tooManyRequests } from '../http.mjs'
import { iso } from '../http.mjs'
import { hashArticleContent } from '../content-hash.mjs'
import { hashReviewBundle } from '../review-hash.mjs'
import { evaluateProposal } from '../review-policy.mjs'
import { getContributorByOwnerAddress, getContributorById, normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import { notificationEnabled } from '../repositories/account-repository.mjs'
import { getArticleBySlug, getForkOrigin } from '../repositories/article-repository.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import { findTopicBySlugOrName } from '../repositories/topic-repository.mjs'
import { isSupportedReference } from './reference-checker.mjs'
import { isEditorialModerator, requireModeratorOrQualifiedReviewer, topicQualificationEnforced } from './reviewer-policy.mjs'
import { recordReputationEvent } from './reputation-service.mjs'
import { recordEngagementForActor } from './analytics-service.mjs'
import {
  getProposal,
  insertProposal,
  listProposalContributorAddresses,
  listOpenProposalsForReview,
  listProposalReviews,
  listProposalsByProposer,
  listProposalsForArticle,
  markStaleProposals,
  updateProposalStatus,
  upsertProposalReview,
} from '../repositories/proposal-repository.mjs'

const VERDICTS = new Set(['approved', 'changes_requested', 'rejected'])
const PROPOSAL_STATUSES = new Set(['open', 'approved', 'rejected', 'merged', 'withdrawn', 'stale'])

function requireContributor(contributor) {
  if (!contributor) throw badRequest('Link a contributor profile before proposing edits.')
  return contributor
}

function cleanString(value, field, { required = false, max = 1000 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw badRequest(`${field} is required.`)
    return ''
  }
  if (typeof value !== 'string') throw badRequest(`${field} must be a string.`)
  const normalized = value.trim().normalize('NFC')
  if (required && !normalized) throw badRequest(`${field} is required.`)
  if (normalized.length > max) throw badRequest(`${field} must be ${max} characters or fewer.`)
  return normalized
}

function cleanStringList(value, field, { maxItems = 30, maxLength = 500, reference = false } = {}) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw badRequest(`${field} must be an array.`)
  if (value.length > maxItems) throw badRequest(`${field} must contain at most ${maxItems} items.`)
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') throw badRequest(`${field} entries must be strings.`)
    const normalized = item.trim().normalize('NFC')
    if (!normalized) continue
    if (normalized.includes(',')) throw badRequest(`${field} entries cannot contain commas.`)
    if (normalized.length > maxLength) throw badRequest(`${field} entries must be ${maxLength} characters or fewer.`)
    if (reference && !isSupportedReference(normalized)) {
      throw badRequest(`${field} entries must be valid HTTP(S) URLs or DOI/ISBN identifiers.`)
    }
    out.push(normalized)
  }
  return [...new Set(out)]
}

function toContributorRef(username, name) {
  return username ? { username, name: name || username } : null
}

function toReview(row) {
  return {
    id: row.id,
    proposalId: row.proposalId,
    verdict: row.verdict,
    body: row.body,
    accuracyOk: row.accuracyOk ?? null,
    sourcesOk: row.sourcesOk ?? null,
    qualityOk: row.qualityOk ?? null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    reviewer: toContributorRef(row.reviewerUsername, row.reviewerName),
  }
}

function toProposal(row, reviews = []) {
  return {
    id: row.id,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    baseRevisionId: row.baseRevisionId,
    baseRevisionNumber: row.baseRevisionNumber ?? null,
    baseContentHash: row.baseContentHash ?? null,
    proposerId: row.proposerId,
    proposer: toContributorRef(row.proposerUsername, row.proposerName),
    origin: row.origin,
    sourceArticleId: row.sourceArticleId ?? null,
    sourceRevisionId: row.sourceRevisionId ?? null,
    title: row.title,
    summary: row.summary,
    topic: row.topic,
    tags: row.tags || [],
    content: row.content,
    referenceUrls: row.referenceUrls || [],
    rationale: row.rationale,
    contentHash: row.contentHash,
    status: row.status,
    reviewHash: row.reviewHash ?? null,
    mergedRevisionId: row.mergedRevisionId ?? null,
    mergedAt: iso(row.mergedAt),
    stale: PROPOSAL_STATUSES.has(row.status) && ['open', 'approved'].includes(row.status)
      ? row.baseRevisionId !== row.articleCurrentRevisionId
      : false,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    reviews: reviews.map(toReview),
  }
}

function summarize(proposals) {
  const summary = { total: 0, open: 0, approved: 0, rejected: 0, merged: 0, withdrawn: 0, stale: 0 }
  for (const proposal of proposals) {
    summary.total += 1
    if (summary[proposal.status] !== undefined) summary[proposal.status] += 1
  }
  return summary
}

function groupReviews(reviews) {
  const byProposal = new Map()
  for (const review of reviews) {
    const list = byProposal.get(review.proposalId) || []
    list.push(review)
    byProposal.set(review.proposalId, list)
  }
  return byProposal
}

// The review-bundle commitment recorded on-chain must be computable by anyone
// from public data, so it is always derived from the current review set.
// Collaboratively-authored proposals also commit to every credited
// contributor wallet so co-authorship is frozen into the on-chain hash.
async function reviewBundleInput(db, proposal, reviews) {
  const contributors = await listProposalContributorAddresses(db, proposal.id)
  return {
    articleSlug: proposal.articleSlug,
    baseContentHash: proposal.baseContentHash,
    proposedContentHash: proposal.contentHash,
    proposer: proposal.proposerAddress || '',
    reviews: reviews.map((review) => ({ reviewer: review.reviewerAddress || '', verdict: review.verdict, body: review.body })),
    contributors,
  }
}

export function createProposalService(db, { notify } = {}) {
  async function notifyIfEnabled(recipientAddress, flag, params) {
    if (typeof notify !== 'function') return
    if (!(await notificationEnabled(db, recipientAddress, flag))) return
    await notify(params)
  }

  async function withReviews(proposals) {
    const reviews = await listProposalReviews(db, proposals.map((row) => row.id))
    const byProposal = groupReviews(reviews)
    return proposals.map((row) => toProposal(row, byProposal.get(row.id) || []))
  }

  // Recomputes a proposal's status from its current reviews and stores the
  // review-bundle commitment whenever the outcome is decided. Only proposals
  // that are still live (open/approved) are evaluated; terminal states are
  // left alone.
  async function evaluateAndStore(proposal) {
    if (!['open', 'approved'].includes(proposal.status)) return proposal.status
    const reviews = await listProposalReviews(db, [proposal.id])
    const ownerWallet = await getArticlePublisherWallet(db, proposal.articleSlug, proposal.articleId)
    const ownerAddress = normalizeWalletAddress(ownerWallet)
    const verdicts = reviews.map((review) => ({
      reviewerId: review.reviewerId,
      verdict: review.verdict,
      isOwner: Boolean(ownerAddress && normalizeWalletAddress(review.reviewerAddress) === ownerAddress),
    }))
    const approvalsRequired = Number(process.env.PROPOSAL_APPROVALS_REQUIRED) || 2
    const evaluation = evaluateProposal({ reviews: verdicts, approvalsRequired })
    const reviewHash = evaluation.status === 'open'
      ? null
      : hashReviewBundle(await reviewBundleInput(db, proposal, reviews))
    const updated = await updateProposalStatus(db, proposal.id, { status: evaluation.status, reviewHash })
    return updated?.status || proposal.status
  }

  return {
    // Public: proposals and reviews for an article.
    async listForArticle(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      await markStaleProposals(db, article.id)
      const rows = await listProposalsForArticle(db, article.id)
      const items = await withReviews(rows)
      return {
        articleSlug: article.slug,
        currentRevisionId: article.revisionId,
        items,
        summary: summarize(items),
      }
    },

    // Authenticated: proposals the contributor authored.
    async listMine(ownerAddress) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const rows = await listProposalsByProposer(db, contributor.id)
      return { items: await withReviews(rows) }
    },

    // Authenticated: open proposals awaiting this contributor's review.
    async listInbox(ownerAddress) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const rows = await listOpenProposalsForReview(db, contributor.id)
      return { items: await withReviews(rows) }
    },

    // Authenticated: propose edits to an article's current revision.
    async create(ownerAddress, slug, input) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (!article.revisionId) throw badRequest('This article has no published revision to propose edits to.')
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))

      // Merge-back: `forkSlug` names an article that was forked FROM this one.
      // The proposal targets this (source) article, defaults its content to
      // the fork's current revision, and records the fork as its source so
      // attribution survives indexing.
      const forkSlug = cleanString(input?.forkSlug, 'forkSlug', { required: false, max: 160 })
      let fork = null
      if (forkSlug) {
        const forkArticle = await getArticleBySlug(db, forkSlug)
        if (!forkArticle || !forkArticle.revisionId) throw notFound('The fork article does not exist.')
        const origin = await getForkOrigin(db, forkArticle.id)
        if (!origin || origin.sourceSlug !== article.slug) {
          throw badRequest('The specified article is not a verified fork of this article.')
        }
        fork = forkArticle
      }
      const source = fork ? {
        title: input?.title ?? fork.title,
        summary: input?.summary ?? fork.summary,
        topic: input?.topic ?? fork.topic,
        tags: input?.tags ?? fork.tags,
        content: input?.content ?? fork.content,
        referenceUrls: input?.referenceUrls ?? input?.references ?? fork.referenceUrls,
      } : input

      const title = cleanString(source?.title, 'title', { required: true, max: 160 })
      const summary = cleanString(source?.summary, 'summary', { required: true, max: 320 })
      const topicInput = cleanString(source?.topic, 'topic', { required: true, max: 120 })
      const tags = cleanStringList(source?.tags, 'tags', { maxItems: 30, maxLength: 80 })
      const referenceUrls = cleanStringList(source?.referenceUrls ?? source?.references, 'referenceUrls', { maxItems: 30, maxLength: 500, reference: true })
      const content = cleanString(source?.content, 'content', { required: true, max: 200000 })
      const rationale = cleanString(input?.rationale, 'rationale', { max: 2000 })

      const topic = await findTopicBySlugOrName(db, topicInput)
      const topicName = (topic?.name || topicInput).normalize('NFC')
      const contentHash = hashArticleContent({ title, summary, topic: topicName, tags, content, references: referenceUrls })

      let baseRevisionId = article.revisionId
      if (input?.baseRevisionId !== undefined && input?.baseRevisionId !== null && input?.baseRevisionId !== '') {
        const base = await db.query(
          `select id from content.article_revisions where id = $1::uuid and article_id = $2::uuid limit 1`,
          [String(input.baseRevisionId), article.id],
        )
        if (!base.rows[0]) throw badRequest('baseRevisionId does not belong to this article.')
        baseRevisionId = base.rows[0].id
      }

      let id
      try {
        id = await insertProposal(db, {
          articleId: article.id,
          baseRevisionId,
          proposerId: contributor.id,
          origin: 'human',
          sourceArticleId: fork?.id || null,
          sourceRevisionId: fork?.revisionId || null,
          title,
          summary,
          topic: topicName,
          tags,
          content,
          referenceUrls,
          rationale,
          contentHash,
        })
      } catch (error) {
        if (error?.code === '23505') throw conflict('An identical open proposal already exists for this article.')
        throw error
      }
      const proposal = await getProposal(db, id)
      // Server-side engagement counter for the proposal.
      await recordEngagementForActor(db, { articleId: article.id, event: 'proposal', actorKey: ownerAddress })
      return { proposal: toProposal(proposal) }
    },

    // Authenticated: submit or update a review verdict on an open proposal.
    async submitReview(ownerAddress, rawProposalId, input) {
      const proposal = await getProposal(db, rawProposalId)
      if (!proposal) throw notFound('The requested proposal does not exist.')
      if (proposal.status !== 'open') throw conflict('This proposal is no longer open for review.')

      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      if (contributor.id === proposal.proposerId) {
        throw forbidden('You cannot review your own proposal.')
      }

      const verdict = typeof input?.verdict === 'string' ? input.verdict : ''
      if (!VERDICTS.has(verdict)) throw badRequest('verdict must be one of: approved, changes_requested, rejected.')
      const body = cleanString(input?.body ?? input?.summary, 'body', { max: 4000 })
      const flag = (value) => (typeof value === 'boolean' ? value : null)
      const accuracyOk = flag(input?.accuracyOk)
      const sourcesOk = flag(input?.sourcesOk)
      const qualityOk = flag(input?.qualityOk)

      const dailyLimit = Number(process.env.PROPOSAL_REVIEW_DAILY_LIMIT) || 50
      const recent = await db.query(
        `select count(*)::int as count from content.proposal_reviews
          where reviewer_id = $1::uuid and created_at > now() - interval '24 hours'`,
        [contributor.id],
      )
      if ((recent.rows[0]?.count || 0) >= dailyLimit) {
        throw tooManyRequests(`Review limit reached (${dailyLimit} per day). Try again later.`)
      }
      const minScore = Number(process.env.REVIEW_MIN_REPUTATION_SCORE) || 0
      if (minScore > 0) {
        const stats = await getContributorById(db, contributor.id)
        if ((Number(stats?.reputationScore) || 0) < minScore) {
          throw forbidden(`A reputation score of ${minScore} is required to review proposals.`)
        }
      }

      // Topic-expertise gate: proposal reviews are subject-matter decisions,
      // so they follow the same reviewer policy as article reviews and claim
      // decisions. The article owner (final publication authority) and
      // editorial moderators are exempt; everyone else needs an approved
      // qualification for the proposal's topic.
      const publisherWallet = await getArticlePublisherWallet(db, proposal.articleSlug, proposal.articleId)
      const callerWallet = normalizeWalletAddress(ownerAddress)
      const isOwner = Boolean(callerWallet && callerWallet === normalizeWalletAddress(publisherWallet))
      if (!isOwner && !isEditorialModerator(ownerAddress) && topicQualificationEnforced()) {
        const revision = await db.query(
          `select topic_id as "topicId" from content.article_revisions where id = $1::uuid limit 1`,
          [proposal.baseRevisionId],
        )
        await requireModeratorOrQualifiedReviewer(db, ownerAddress, contributor.id, revision.rows[0]?.topicId || null)
      }

      await upsertProposalReview(db, {
        proposalId: proposal.id,
        reviewerId: contributor.id,
        verdict,
        body,
        accuracyOk,
        sourcesOk,
        qualityOk,
      })

      const status = await evaluateAndStore(proposal)

      // Credit the proposer when their proposal reaches approved status; the
      // reviewer is recorded as actor so the credit is attributable.
      if (status === 'approved' && proposal.proposerId) {
        await recordReputationEvent(db, {
          contributorId: proposal.proposerId,
          eventType: 'accepted_proposal',
          articleId: proposal.articleId || null,
          actorContributorId: contributor.id,
          idempotencyKey: `accepted_proposal:${proposal.id}`,
          detail: { proposalId: proposal.id },
        })
      }

      if (proposal.proposerAddress && proposal.proposerAddress !== ownerAddress) {
        await notifyIfEnabled(proposal.proposerAddress, 'notify_review_activity', {
          recipientAddress: proposal.proposerAddress,
          title: 'Proposal review updated',
          body: `${contributor.username || contributor.name || 'A contributor'} reviewed your proposal "${proposal.title}" for ${proposal.articleSlug}; status is now ${status}.`,
          targetUrl: `/articles/${proposal.articleSlug}/proposals`,
        })
      }

      const updated = await getProposal(db, proposal.id)
      const reviews = await listProposalReviews(db, [proposal.id])
      return { proposal: toProposal(updated, reviews) }
    },

    // Authenticated: withdraw own proposal while it is still live.
    async withdraw(ownerAddress, rawProposalId) {
      const proposal = await getProposal(db, rawProposalId)
      if (!proposal) throw notFound('The requested proposal does not exist.')
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      if (contributor.id !== proposal.proposerId) {
        throw forbidden('Only the proposer may withdraw this proposal.')
      }
      if (!['open', 'approved'].includes(proposal.status)) {
        throw conflict(`This proposal cannot be withdrawn from status '${proposal.status}'.`)
      }
      const updated = await updateProposalStatus(db, proposal.id, { status: 'withdrawn', reviewHash: null })
      if (!updated) throw conflict('This proposal cannot be withdrawn.')
      const fresh = await getProposal(db, proposal.id)
      return { proposal: toProposal(fresh) }
    },
  }
}
