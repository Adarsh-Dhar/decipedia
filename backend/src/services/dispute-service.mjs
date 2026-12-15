import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'
import { getContributorByOwnerAddress, normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import { notificationEnabled } from '../repositories/account-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import { isSupportedReference } from './reference-checker.mjs'
import { recordReputationEvent } from './reputation-service.mjs'
import { recordEngagementForActor } from './analytics-service.mjs'
import { getProposal } from '../repositories/proposal-repository.mjs'
import { getClaim } from '../repositories/claim-repository.mjs'
import {
  getActiveRetraction,
  getDispute,
  getDisputeForUpdate,
  insertDispute,
  insertRetraction,
  listDisputesByReporter,
  listDisputesForArticle,
  listRetractionsForArticle,
  updateDisputeStatus,
  withdrawRetraction,
} from '../repositories/dispute-repository.mjs'

function requireContributor(contributor) {
  if (!contributor) throw badRequest('Link a contributor profile before reporting claims.')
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

function cleanUrlList(value, field, { maxItems = 10, maxLength = 500 } = {}) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw badRequest(`${field} must be an array.`)
  if (value.length > maxItems) throw badRequest(`${field} must contain at most ${maxItems} items.`)
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') throw badRequest(`${field} entries must be strings.`)
    const normalized = item.trim().normalize('NFC')
    if (!normalized) continue
    if (normalized.length > maxLength) throw badRequest(`${field} entries must be ${maxLength} characters or fewer.`)
    if (!isSupportedReference(normalized)) {
      throw badRequest(`${field} entries must be valid HTTP(S) URLs or DOI/ISBN identifiers.`)
    }
    out.push(normalized)
  }
  return [...new Set(out)]
}

function person(username, name) {
  return username ? { username, name: name || username } : null
}

function toDispute(row) {
  return {
    id: row.id,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    revisionId: row.revisionId,
    revisionNumber: row.revisionNumber ?? null,
    reporterId: row.reporterId,
    reporter: person(row.reporterUsername, row.reporterName),
    claimText: row.claimText,
    reason: row.reason,
    evidenceUrls: row.evidenceUrls || [],
    status: row.status,
    resolutionNote: row.resolutionNote ?? null,
    resolvedBy: person(row.resolvedByUsername, row.resolvedByName),
    resolvedAt: iso(row.resolvedAt),
    correctionProposalId: row.correctionProposalId ?? null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

function toRetraction(row) {
  return {
    id: row.id,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    revisionId: row.revisionId,
    revisionNumber: row.revisionNumber ?? null,
    retractedById: row.retractedById,
    retractedBy: person(row.retractedByUsername, row.retractedByName),
    reason: row.reason,
    active: row.withdrawnAt == null,
    createdAt: iso(row.createdAt),
    withdrawnAt: iso(row.withdrawnAt),
  }
}

async function resolveRevisionId(db, article, rawRevisionId) {
  if (rawRevisionId === undefined || rawRevisionId === null || rawRevisionId === '') {
    return article.revisionId
  }
  const result = await db.query(
    `select id from content.article_revisions where id = $1::uuid and article_id = $2::uuid limit 1`,
    [String(rawRevisionId), article.id],
  )
  if (!result.rows[0]) throw badRequest('revisionId does not belong to this article.')
  return result.rows[0].id
}

export function createDisputeService(db, { notify, claims } = {}) {
  async function notifyIfEnabled(recipientAddress, flag, params) {
    if (typeof notify !== 'function') return
    if (!(await notificationEnabled(db, recipientAddress, flag))) return
    await notify(params)
  }

  async function isArticleOwner(ownerAddress, article) {
    const wallet = await getArticlePublisherWallet(db, article.slug, article.id)
    const normalizedOwner = normalizeWalletAddress(ownerAddress)
    return Boolean(normalizedOwner && normalizedOwner === normalizeWalletAddress(wallet))
  }

  return {
    // Public: disputes and retractions for an article.
    async listForArticle(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const [disputes, retractions] = await Promise.all([
        listDisputesForArticle(db, article.id),
        listRetractionsForArticle(db, article.id),
      ])
      return {
        articleSlug: article.slug,
        disputes: disputes.map(toDispute),
        retractions: retractions.map(toRetraction),
      }
    },

    // Authenticated: disputes the contributor reported.
    async listMine(ownerAddress) {
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) return { items: [] }
      const rows = await listDisputesByReporter(db, contributor.id)
      return { items: rows.map(toDispute) }
    },

    // Authenticated: report a disputed claim on a revision.
    async report(ownerAddress, slug, input) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const claimText = cleanString(input?.claimText, 'claimText', { required: true, max: 1000 })
      const reason = cleanString(input?.reason, 'reason', { required: true, max: 2000 })
      const evidenceUrls = cleanUrlList(input?.evidenceUrls ?? input?.evidence, 'evidenceUrls')
      const revisionId = await resolveRevisionId(db, article, input?.revisionId)

      const id = await insertDispute(db, {
        articleId: article.id,
        revisionId,
        reporterId: contributor.id,
        claimText,
        reason,
        evidenceUrls,
      })
      const dispute = await getDispute(db, id)
      return { dispute: toDispute(dispute) }
    },

    // Authenticated: reporter withdraws an open dispute.
    async withdrawDispute(ownerAddress, rawDisputeId) {
      const dispute = await getDispute(db, rawDisputeId)
      if (!dispute) throw notFound('The requested dispute does not exist.')
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      if (contributor.id !== dispute.reporterId) {
        throw forbidden('Only the reporter may withdraw this dispute.')
      }
      if (dispute.status !== 'open') throw conflict(`This dispute cannot be withdrawn from status '${dispute.status}'.`)
      const updated = await updateDisputeStatus(db, dispute.id, { status: 'withdrawn' })
      if (!updated) throw conflict('This dispute cannot be withdrawn.')
      const fresh = await getDispute(db, dispute.id)
      return { dispute: toDispute(fresh) }
    },

    // Authenticated: the article owner accepts or rejects an open dispute.
    async resolve(ownerAddress, rawDisputeId, input) {
      const dispute = await getDispute(db, rawDisputeId)
      if (!dispute) throw notFound('The requested dispute does not exist.')
      const article = await getArticleBySlug(db, dispute.articleSlug)
      if (!article) throw notFound('The requested article does not exist.')
      if (!(await isArticleOwner(ownerAddress, article))) {
        throw forbidden('Only the article owner may resolve disputes.')
      }
      const status = input?.status
      if (status !== 'accepted' && status !== 'rejected') {
        throw badRequest("status must be 'accepted' or 'rejected'.")
      }
      const resolutionNote = cleanString(input?.resolutionNote, 'resolutionNote', { max: 2000 })

      let correctionProposalId = null
      if (input?.correctionProposalId !== undefined && input?.correctionProposalId !== null && input?.correctionProposalId !== '') {
        const proposal = await getProposal(db, String(input.correctionProposalId))
        if (!proposal || proposal.articleId !== article.id) {
          throw badRequest('correctionProposalId does not reference a proposal for this article.')
        }
        correctionProposalId = proposal.id
      }

      const resolver = await getContributorByOwnerAddress(db, ownerAddress)
      // Dispute update and claim-status sync commit atomically: lock the
      // dispute, validate it is still open, apply the resolution, then sync
      // the linked claim inside the same transaction.
      await db.withTransaction(async (tx) => {
        const locked = await getDisputeForUpdate(tx, dispute.id)
        if (!locked || locked.status !== 'open') {
          throw conflict('This dispute is no longer open.')
        }
        const updated = await updateDisputeStatus(tx, dispute.id, {
          status,
          resolutionNote,
          resolvedById: resolver?.id || null,
          correctionProposalId,
        })
        if (!updated) throw conflict('This dispute is no longer open.')

        if (locked.claimId && claims?.syncFromDispute) {
          const claim = await getClaim(tx, locked.claimId)
          const target = status === 'accepted'
            ? (claim && claim.status !== 'disputed' && claim.status !== 'retracted' ? 'disputed' : null)
            : (claim?.status === 'disputed' ? 'active' : null)
          if (claim && target) {
            await claims.syncFromDispute(tx, {
              claimId: locked.claimId,
              status: target,
              reason: `Dispute ${status}${resolutionNote ? `: ${resolutionNote}` : ''}`.slice(0, 2000),
              actorId: resolver?.id || null,
              actorUsername: resolver?.username || null,
              actorName: resolver?.name || null,
            })
          }
        }
      })

      // Credit the reporter when their dispute is accepted — the resolver is
      // recorded as the actor so self-awarded credit is impossible.
      if (status === 'accepted' && dispute.reporterId) {
        await recordEngagementForActor(db, { articleId: article.id, event: 'accepted-correction', actorKey: ownerAddress })
        await recordReputationEvent(db, {
          contributorId: dispute.reporterId,
          eventType: 'accepted_correction',
          articleId: article.id,
          actorContributorId: resolver?.id || null,
          idempotencyKey: `accepted_correction:${dispute.id}`,
          detail: { disputeId: dispute.id },
        })
      }

      if (dispute.reporterAddress && dispute.reporterAddress !== ownerAddress) {
        await notifyIfEnabled(dispute.reporterAddress, 'notify_review_activity', {
          recipientAddress: dispute.reporterAddress,
          title: `Dispute ${status}`,
          body: `Your dispute about "${dispute.claimText.slice(0, 80)}" on ${dispute.articleSlug} was ${status}.`,
          targetUrl: `/articles/${dispute.articleSlug}/disputes`,
        })
      }

      const fresh = await getDispute(db, dispute.id)
      return { dispute: toDispute(fresh) }
    },

    // Authenticated: article owner marks the article (or one revision)
    // retracted. Content is never removed; revisions stay readable.
    async retract(ownerAddress, slug, input) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (!(await isArticleOwner(ownerAddress, article))) {
        throw forbidden('Only the article owner may retract content.')
      }
      const reason = cleanString(input?.reason, 'reason', { required: true, max: 2000 })
      const revisionId = input?.revisionId
        ? await resolveRevisionId(db, article, input.revisionId)
        : null
      const retractor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!retractor) throw badRequest('Link a contributor profile before retracting content.')

      try {
        await insertRetraction(db, {
          articleId: article.id,
          revisionId,
          retractedById: retractor?.id || null,
          reason,
        })
        const retraction = await getActiveRetraction(db, article.id, revisionId)
        return { retraction: toRetraction(retraction) }
      } catch (error) {
        if (error?.code === '23505') throw conflict('An active retraction already exists for this scope.')
        throw error
      }
    },

    // Authenticated: article owner lifts a retraction.
    async withdrawRetraction(ownerAddress, rawRetractionId) {
      const result = await db.query(
        `select t.id, t.article_id as "articleId", a.slug as "articleSlug"
           from content.article_retractions t
           join content.articles a on a.id = t.article_id
          where t.id = $1::uuid limit 1`,
        [rawRetractionId],
      )
      const row = result.rows[0]
      if (!row) throw notFound('The requested retraction does not exist.')
      const article = await getArticleBySlug(db, row.articleSlug)
      if (!article || !(await isArticleOwner(ownerAddress, article))) {
        throw forbidden('Only the article owner may lift retractions.')
      }
      const updated = await withdrawRetraction(db, row.id)
      if (!updated) throw conflict('This retraction is already withdrawn.')
      return { ok: true }
    },
  }
}
