import { getArticleBySlug } from '../repositories/article-repository.mjs'
import {
  getRevisionIdForArticle,
  listCheckEventsForArticle,
  listChecksForArticle,
  upsertReferenceCheck,
} from '../repositories/reference-repository.mjs'
import { getAccountDraft } from '../repositories/account-repository.mjs'
import { checkUrl, extractReferenceIdentifier, normalizeReferenceKey } from './reference-checker.mjs'
import { fetchReferenceMetadata } from './reference-metadata.mjs'
import { badRequest, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

// Statuses that mean "the source could not be confirmed". Kept in sync with
// the CHECK constraint in supabase/migrations/20261219000000_platform_gaps.sql.
export const UNHEALTHY_STATUSES = new Set([
  'broken', 'blocked', 'unauthorized', 'forbidden', 'rate_limited', 'soft_404', 'paywall',
])

const RECHECK_WINDOW_MS = 60 * 60 * 1000
const RECHECK_LIMIT = 30
const MAX_DRAFT_URLS = 30

// Per-owner sliding-window limiter for on-demand checks. In-process only:
// it protects the API from being used as a free URL prober, which is enough
// for a single-instance deployment.
function createLimiter({ windowMs, max }) {
  const hits = new Map()
  return (key) => {
    const now = Date.now()
    const list = (hits.get(key) || []).filter((stamp) => now - stamp < windowMs)
    if (list.length >= max) {
      hits.set(key, list)
      return false
    }
    list.push(now)
    hits.set(key, list)
    return true
  }
}

const canRecheckArticle = createLimiter({ windowMs: RECHECK_WINDOW_MS, max: 10 })
const canCheckDraft = createLimiter({ windowMs: RECHECK_WINDOW_MS, max: 30 })

function toCheckItem(row) {
  const details = row.details && typeof row.details === 'object' ? row.details : {}
  return {
    url: row.url,
    revisionId: row.revisionId,
    revisionNumber: row.revisionNumber ?? null,
    status: row.status,
    httpStatus: row.httpStatus ?? null,
    finalUrl: row.finalUrl ?? null,
    checkedAt: row.checkedAt ? iso(row.checkedAt) : null,
    errorCode: row.errorCode ?? null,
    identifierType: row.identifierType ?? null,
    identifier: row.identifier ?? null,
    title: row.title ?? null,
    publisher: row.publisher ?? null,
    publishedDate: row.publishedDate ?? null,
    contentChanged: details.contentChanged === true,
    soft404: details.soft404 === true,
    paywall: details.paywall === true,
  }
}

function summarize(items) {
  const summary = { total: items.length, pending: 0 }
  for (const item of items) {
    const key = item.status === 'rate_limited' ? 'rateLimited'
      : item.status === 'soft_404' ? 'soft404'
      : item.status
    summary[key] = (summary[key] || 0) + 1
  }
  summary.healthy = (summary.reachable || 0) + (summary.redirected || 0)
  summary.unhealthy = items.filter((item) => UNHEALTHY_STATUSES.has(item.status)).length
  return summary
}

// Runs one URL through the checker and stores the result. Identifier metadata
// is fetched only for successful checks so paywalled/broken pages do not pay
// for a lookup.
async function runCheck(db, revisionId, url) {
  const outcome = await checkUrl(url)
  const identifier = extractReferenceIdentifier(url) || (outcome.finalUrl ? extractReferenceIdentifier(outcome.finalUrl) : null)
  const metadata = identifier && (outcome.status === 'reachable' || outcome.status === 'redirected')
    ? await fetchReferenceMetadata(identifier)
    : null
  const checkId = await upsertReferenceCheck(db, {
    revisionId,
    url,
    status: outcome.status,
    httpStatus: outcome.httpStatus,
    finalUrl: outcome.finalUrl,
    errorCode: outcome.errorCode,
    identifierType: identifier?.type ?? null,
    identifier: identifier?.value ?? null,
    title: metadata?.title ?? null,
    publisher: metadata?.publisher ?? null,
    publishedDate: metadata?.publishedDate ?? null,
    details: outcome.details || {},
  })
  return { checkId, outcome, identifier }
}

export function createReferenceService(db) {
  async function resolveRevision(article, { revisionId = null, revisionNumber = null } = {}) {
    if (!revisionId && revisionNumber === null) return article.revisionId
    const resolved = await getRevisionIdForArticle(db, article.id, { revisionId, revisionNumber })
    if (!resolved) throw notFound('The requested revision does not exist for this article.')
    return resolved
  }

  return {
    // Public: latest check results for a revision's references. Defaults to
    // the current revision; `revision` (uuid or revision number) selects a
    // historical one. Results are deduplicated by canonical reference key so
    // the same DOI cited through different URLs is reported once.
    async listForArticle(slug, { revisionId = null, revisionNumber = null } = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const targetRevisionId = await resolveRevision(article, { revisionId, revisionNumber })
      const checks = await listChecksForArticle(db, article.id, { revisionId: targetRevisionId })
      const byUrl = new Map(checks.map((row) => [row.url, row]))

      const seen = new Set()
      const items = []
      let duplicates = 0
      const referenceUrls = targetRevisionId === article.revisionId
        ? (article.referenceUrls || [])
        : await revisionReferenceUrls(db, targetRevisionId)
      for (const url of referenceUrls) {
        const key = normalizeReferenceKey(url)
        if (seen.has(key)) {
          duplicates += 1
          continue
        }
        seen.add(key)
        const check = byUrl.get(url)
        items.push({
          url,
          revisionId: targetRevisionId,
          revisionNumber: check?.revisionNumber ?? null,
          status: check?.status || 'pending',
          httpStatus: check?.httpStatus ?? null,
          finalUrl: check?.finalUrl ?? null,
          checkedAt: check?.checkedAt ? iso(check.checkedAt) : null,
          errorCode: check?.errorCode ?? null,
          identifierType: check?.identifierType ?? null,
          identifier: check?.identifier ?? null,
          title: check?.title ?? null,
          publisher: check?.publisher ?? null,
          publishedDate: check?.publishedDate ?? null,
          contentChanged: check?.details?.contentChanged === true,
          soft404: check?.details?.soft404 === true,
          paywall: check?.details?.paywall === true,
        })
      }
      return {
        articleSlug: article.slug,
        revisionId: targetRevisionId,
        items,
        summary: { ...summarize(items), duplicates },
      }
    },

    // Public: append-only check history for an article (optionally scoped
    // to one revision).
    async listHistoryForArticle(slug, { revisionId = null, limit = 200 } = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const events = await listCheckEventsForArticle(db, article.id, { revisionId, limit })
      return {
        articleSlug: article.slug,
        items: events.map((row) => ({
          ...toCheckItem({ ...row, revisionId: row.revisionId }),
          checkedAt: row.checkedAt ? iso(row.checkedAt) : null,
        })),
      }
    },

    // Authenticated: re-run checks for the article's current revision right
    // now instead of waiting for the background worker. Results are stored
    // like worker checks; the database trigger notifies the author on
    // transitions into unhealthy states.
    async recheckArticle(ownerAddress, slug) {
      if (!canRecheckArticle(ownerAddress)) {
        throw forbidden('Too many re-check requests. Try again later.')
      }
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (!article.revisionId) throw badRequest('This article has no published revision.')
      const urls = (article.referenceUrls || []).slice(0, RECHECK_LIMIT)
      const results = []
      for (const url of urls) {
        // Sequential on purpose: on-demand checks are user-triggered and
        // small; the worker handles bulk concurrency.
        // eslint-disable-next-line no-await-in-loop
        results.push(await runCheck(db, article.revisionId, url))
      }
      const items = results.map(({ outcome }) => outcome.status)
      return {
        articleSlug: article.slug,
        checked: results.length,
        summary: summarizeStatuses(items),
      }
    },

    // Authenticated: check a draft's reference URLs without storing results.
    // Gives authors reachability feedback while editing; nothing is written
    // because drafts are not immutable revisions.
    async checkDraftReferences(ownerAddress, draftId) {
      if (!canCheckDraft(ownerAddress)) {
        throw forbidden('Too many reference checks. Try again later.')
      }
      const draft = await getAccountDraft(db, ownerAddress, draftId)
      if (!draft) throw notFound('The requested draft does not exist.')
      const urls = (draft.referenceUrls || []).slice(0, MAX_DRAFT_URLS)
      const items = []
      for (const url of urls) {
        // eslint-disable-next-line no-await-in-loop
        const outcome = await checkUrl(url)
        items.push({
          url,
          status: outcome.status,
          httpStatus: outcome.httpStatus ?? null,
          finalUrl: outcome.finalUrl ?? null,
          errorCode: outcome.errorCode ?? null,
        })
      }
      return { draftId: draft.id, items, summary: summarizeStatuses(items.map((item) => item.status)) }
    },
  }
}

async function revisionReferenceUrls(db, revisionId) {
  const result = await db.query(
    `select reference_urls as "referenceUrls" from content.article_revisions where id = $1::uuid`,
    [revisionId],
  )
  return result.rows[0]?.referenceUrls || []
}

function summarizeStatuses(statuses) {
  const summary = { total: statuses.length }
  for (const status of statuses) {
    const key = status === 'rate_limited' ? 'rateLimited' : status === 'soft_404' ? 'soft404' : status
    summary[key] = (summary[key] || 0) + 1
  }
  return summary
}
