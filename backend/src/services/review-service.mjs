import {
  countRecentReviewsByContributor,
  createReviewRequest,
  getContributorOwnerAddress,
  getContributorReview,
  getOpenRequestForRevision,
  getReviewRequest,
  insertReview,
  listOpenReviewRequests,
  listReviewRequestsForArticle,
  listReviewsForRequests,
} from '../repositories/review-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getContributorById, getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { notificationEnabled } from '../repositories/account-repository.mjs'
import { requireModeratorOrQualifiedReviewer } from './reviewer-policy.mjs'
import { recordReputationEvent } from './reputation-service.mjs'
import { badRequest, conflict, forbidden, notFound, tooManyRequests } from '../http.mjs'
import { iso } from '../http.mjs'

const VERDICTS = new Set(['approved', 'changes_requested', 'rejected'])

function requireContributor(contributor) {
  if (!contributor) throw badRequest('Link a contributor profile before reviewing articles.')
  return contributor
}

function toRequest(row, reviews = []) {
  return {
    id: row.id,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    revisionId: row.revisionId,
    revisionNumber: row.revisionNumber ?? null,
    contentHash: row.contentHash ?? null,
    requester: row.requesterUsername ? { username: row.requesterUsername, name: row.requesterName } : null,
    status: row.status,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    reviews: reviews.map(toReview),
  }
}

function toReview(row) {
  return {
    id: row.id,
    requestId: row.requestId,
    verdict: row.verdict,
    summary: row.summary,
    createdAt: iso(row.createdAt),
    reviewer: row.reviewerUsername ? { username: row.reviewerUsername, name: row.reviewerName } : null,
  }
}

function summarize(requests) {
  let approved = 0
  let changesRequested = 0
  let rejected = 0
  let reviewCount = 0
  for (const request of requests) {
    for (const review of request.reviews) {
      reviewCount += 1
      if (review.verdict === 'approved') approved += 1
      else if (review.verdict === 'changes_requested') changesRequested += 1
      else if (review.verdict === 'rejected') rejected += 1
    }
  }
  return { reviewCount, approved, changesRequested, rejected }
}

export function createReviewService(db, { notify } = {}) {
  async function notifyIfEnabled(recipientAddress, flag, params) {
    if (typeof notify !== 'function') return
    if (!(await notificationEnabled(db, recipientAddress, flag))) return
    await notify(params)
  }

  return {
    // Public: reviews and summary for an article's current and historical
    // revisions that have review requests.
    async listForArticle(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const requests = await listReviewRequestsForArticle(db, article.id)
      const reviews = await listReviewsForRequests(db, requests.map((row) => row.id))
      const byRequest = new Map()
      for (const review of reviews) {
        const list = byRequest.get(review.requestId) || []
        list.push(review)
        byRequest.set(review.requestId, list)
      }
      const items = requests.map((row) => toRequest(row, byRequest.get(row.id) || []))
      return {
        articleSlug: article.slug,
        currentRevisionId: article.revisionId,
        items,
        summary: summarize(items),
      }
    },

    // Authenticated: open review requests the contributor may act on.
    async listInbox(ownerAddress) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const rows = await listOpenReviewRequests(db, { contributorId: contributor.id })
      const reviews = await listReviewsForRequests(db, rows.map((row) => row.id))
      const byRequest = new Map()
      for (const review of reviews) {
        const list = byRequest.get(review.requestId) || []
        list.push(review)
        byRequest.set(review.requestId, list)
      }
      return { items: rows.map((row) => toRequest(row, byRequest.get(row.id) || [])) }
    },

    // Authenticated: request a community review of the article's current
    // published revision.
    async requestReview(ownerAddress, slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      if (!article.revisionId) throw badRequest('This article has no published revision to review.')
      // Author-only rule: the open review request for a revision belongs to
      // the revision's author. An unrelated contributor must not be able to
      // occupy the article's single open request slot.
      if (article.authorId !== contributor.id) {
        throw forbidden('Only the author of the current revision can request a review.')
      }

      const existing = await getOpenRequestForRevision(db, article.revisionId)
      if (existing) throw conflict('A review request is already open for the current revision.')

      let requestId
      try {
        requestId = await createReviewRequest(db, {
          articleId: article.id,
          revisionId: article.revisionId,
          requesterContributorId: contributor.id,
        })
      } catch (error) {
        if (error?.code === '23505') throw conflict('A review request is already open for the current revision.')
        throw error
      }
      const request = await getReviewRequest(db, requestId)
      return { request: toRequest(request) }
    },

    // Authenticated: submit a verdict against an open request.
    async submitReview(ownerAddress, rawRequestId, input) {
      const request = await getReviewRequest(db, rawRequestId)
      if (!request) throw notFound('The requested review request does not exist.')
      if (request.status !== 'open') throw conflict('This review request is no longer open.')

      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      if (request.revisionAuthorId && contributor.id === request.revisionAuthorId) {
        throw forbidden('You cannot review a revision you authored.')
      }

      const verdict = typeof input?.verdict === 'string' ? input.verdict : ''
      if (!VERDICTS.has(verdict)) throw badRequest('verdict must be one of: approved, changes_requested, rejected.')
      const summary = typeof input?.summary === 'string' ? input.summary.trim().normalize('NFC') : ''
      if (summary.length > 2000) throw badRequest('summary must be 2000 characters or fewer.')
      if (!summary) throw badRequest('summary is required.')

      const existing = await getContributorReview(db, request.id, contributor.id)
      if (existing) throw conflict('You have already reviewed this request.')

      // Anti-gaming guards. The daily cap limits review-farm velocity; the
      // optional reputation floor (REVIEW_MIN_REPUTATION_SCORE, default 0 =
      // off) lets operators require an established track record before a
      // profile can cast verdicts.
      const dailyLimit = Number(process.env.REVIEW_DAILY_LIMIT) || 50
      const recent = await countRecentReviewsByContributor(db, contributor.id, { hours: 24 })
      if (recent >= dailyLimit) {
        throw tooManyRequests(`Review limit reached (${dailyLimit} per day). Try again later.`)
      }
      const minScore = Number(process.env.REVIEW_MIN_REPUTATION_SCORE) || 0
      if (minScore > 0) {
        const stats = await getContributorById(db, contributor.id)
        const score = Number(stats?.reputationScore) || 0
        if (score < minScore) {
          throw forbidden(`A reputation score of ${minScore} is required to review articles.`)
        }
      }
      // Topic-expertise gate: reviewers need an approved qualification for
      // the revision's topic. Editorial moderators may override; operators
      // can relax enforcement entirely with
      // REVIEW_REQUIRE_TOPIC_QUALIFICATION=0. Reputation is not a substitute.
      const revision = await db.query(
        `select topic_id as "topicId" from content.article_revisions where id = $1::uuid limit 1`,
        [request.revisionId],
      )
      const topicId = revision.rows[0]?.topicId
      await requireModeratorOrQualifiedReviewer(db, ownerAddress, contributor.id, topicId)

      let reviewId
      try {
        reviewId = await insertReview(db, {
          requestId: request.id,
          reviewerContributorId: contributor.id,
          verdict,
          summary,
        })
      } catch (error) {
        if (error?.code === '23505') throw conflict('You have already reviewed this request.')
        throw error
      }

      // Credit the reviewer for completed review work.
      await recordReputationEvent(db, {
        contributorId: contributor.id,
        eventType: 'article_review',
        topicId: topicId || null,
        articleId: request.articleId || null,
        idempotencyKey: `article_review:${request.id}:${contributor.id}`,
        detail: { requestId: request.id, verdict },
      })

      // Notify the requester that their review request received a verdict.
      if (request.requesterContributorId && request.requesterContributorId !== contributor.id) {
        const requester = await getContributorOwnerAddress(db, request.requesterContributorId)
        if (requester?.ownerAddress) {
          await notifyIfEnabled(requester.ownerAddress, 'notify_review_activity', {
            recipientAddress: requester.ownerAddress,
            title: 'New review received',
            body: `${contributor.username || contributor.name || 'A contributor'} reviewed ${request.articleSlug} (revision ${request.revisionNumber ?? ''}).`,
            targetUrl: `/articles/${request.articleSlug}/reviews`,
          })
        }
      }
      return { review: { id: reviewId, requestId: request.id, verdict, summary } }
    },
  }
}
