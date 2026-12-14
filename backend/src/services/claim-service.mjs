import {
  countClaimsForArticle,
  deleteClaim,
  getClaim,
  insertClaim,
  listClaimsForArticle,
  listClaimsForContributor,
  listClaimsForRevision,
} from '../repositories/claim-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById, getRevisionByNumber } from '../repositories/revision-repository.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { badRequest, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CLAIM_STATUSES = new Set(['active', 'disputed', 'verified', 'retracted'])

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
  }
}
