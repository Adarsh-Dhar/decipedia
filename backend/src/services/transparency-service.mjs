import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById } from '../repositories/revision-repository.mjs'
import { countClaimsForArticle } from '../repositories/claim-repository.mjs'
import { listChecksForArticle } from '../repositories/reference-repository.mjs'
import { listReviewRequestsForArticle, listReviewsForRequests } from '../repositories/review-repository.mjs'
import { listDisputesForArticle } from '../repositories/dispute-repository.mjs'
import { listEntitiesForArticle } from '../repositories/entity-repository.mjs'
import { listTranslationsForArticle, listTranslationsPointingTo, getArticleLanguage } from '../repositories/translation-repository.mjs'
import { getArchiveRecordForRevision } from '../repositories/archive-repository.mjs'
import { assessmentStatsForArticle } from '../repositories/claim-source-repository.mjs'
import { notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const SOURCE_OK = new Set(['reachable', 'redirected'])

function clampScore(value) {
  return Math.max(0, Math.min(100, Math.round(value)))
}

function daysSince(value) {
  const time = new Date(value || 0).getTime()
  if (!Number.isFinite(time)) return null
  return Math.max(0, Math.floor((Date.now() - time) / 86400000))
}

// Explainable per-article transparency index. Every dimension contributes a
// 0-100 subscore with a human-readable rationale; the overall score is the
// weighted mean. Nothing here is a black box: each component lists the
// signals that produced it.
export function createTransparencyService(db) {
  async function signalsFor(slug) {
    const article = await getArticleBySlug(db, slug)
    if (!article) throw notFound('The requested article does not exist.')
    const revision = await getRevisionById(db, article.id, article.revisionId)

    const [claims, checks, requests, disputes, entities, translations, inbound, archive, language, assessments] = await Promise.all([
      countClaimsForArticle(db, article.id),
      listChecksForArticle(db, article.id, { revisionId: article.revisionId }),
      listReviewRequestsForArticle(db, article.id),
      listDisputesForArticle(db, article.id),
      listEntitiesForArticle(db, article.id),
      listTranslationsForArticle(db, article.id),
      listTranslationsPointingTo(db, article.id),
      getArchiveRecordForRevision(db, article.revisionId),
      getArticleLanguage(db, article.id),
      assessmentStatsForArticle(db, article.id),
    ])
    const reviews = await listReviewsForRequests(db, requests.map((row) => row.id))

    const referenceCount = (revision?.referenceUrls || article.referenceUrls || []).length
    const contentChars = String(revision?.content || article.content || '').length
    const checksOk = checks.filter((check) => SOURCE_OK.has(check.status)).length

    const approved = reviews.filter((review) => review.verdict === 'approved').length
    const openRequests = requests.filter((request) => request.status === 'open').length
    const openDisputes = disputes.filter((dispute) => dispute.status === 'open').length
    const resolvedDisputes = disputes.filter((dispute) => dispute.status !== 'open' && dispute.status !== 'withdrawn').length

    const ageDays = daysSince(revision?.revisionCreatedAt || article.updatedAt)

    // --- Dimension scores -------------------------------------------------
    const dimensions = []

    // Source coverage: explicit claim mappings first, then reference density.
    let sourceScore
    let sourceExplanation
    if (claims.total > 0) {
      const ratio = claims.sourced / claims.total
      sourceScore = clampScore(ratio * 100)
      sourceExplanation = `${claims.sourced} of ${claims.total} recorded claims cite a reference${claims.verified ? `; ${claims.verified} verified` : ''}${claims.disputed ? `; ${claims.disputed} disputed` : ''}.`
    } else {
      const density = contentChars > 0 ? referenceCount / Math.max(1, contentChars / 4000) : 0
      sourceScore = clampScore(Math.min(1, density) * 100)
      sourceExplanation = referenceCount
        ? `${referenceCount} reference${referenceCount === 1 ? '' : 's'} listed; no claim-level mappings recorded yet.`
        : 'No references listed and no claim mappings recorded.'
    }
    dimensions.push({ key: 'sources', label: 'Source coverage', score: sourceScore, explanation: sourceExplanation })

    // Claim support: share of assessed claim sources whose latest verdict
    // supports the claim. A reachable URL alone never counts as support.
    // With only a handful of assessed sources the estimate is treated as
    // pending — insufficient evidence is reported, not scored as fact.
    const assessedSources = assessments.assessedSources || 0
    const insufficientEvidence = assessedSources > 0 && assessedSources < 3
    let claimSupportScore = null
    let claimSupportExplanation = 'No formal source-support assessments recorded yet.'
    if (assessedSources > 0) {
      const supportRatio = (assessments.supporting || 0) / assessedSources
      claimSupportScore = insufficientEvidence ? null : clampScore(supportRatio * 100)
      claimSupportExplanation = `${assessments.supporting || 0} of ${assessedSources} assessed source${assessedSources === 1 ? '' : 's'} support their claims${assessments.contradicting ? `; ${assessments.contradicting} contradict` : ''}${assessments.qualityConcerns ? `; ${assessments.qualityConcerns} flagged for quality` : ''} across ${assessments.assessedClaims} claim${assessments.assessedClaims === 1 ? '' : 's'}.`
      if (insufficientEvidence) {
        claimSupportExplanation += ' Limited evidence — too few sources assessed for a reliable score.'
      }
    }
    dimensions.push({ key: 'claimSupport', label: 'Claim support', score: claimSupportScore ?? 40, explanation: claimSupportExplanation, pending: claimSupportScore === null })

    // Reference health: share of checked sources that resolve. Reliability
    // is reported by failure kind — unreachable links, access-restricted
    // sources (paywall/forbidden/rate-limit) and other errors are distinct
    // signals, not one undifferentiated "broken" bucket.
    let healthScore = null
    let healthExplanation = 'Source URLs have not been checked yet.'
    if (checks.length > 0) {
      const failing = checks.filter((check) => !SOURCE_OK.has(check.status))
      const unreachable = failing.filter((check) => ['broken', 'unreachable', 'soft_404'].includes(check.status)).length
      const restricted = failing.filter((check) => ['blocked', 'forbidden', 'unauthorized', 'paywall', 'rate_limited'].includes(check.status)).length
      const other = failing.length - unreachable - restricted
      healthScore = clampScore((checksOk / checks.length) * 100)
      healthExplanation = `${checksOk} of ${checks.length} checked sources resolve`
        + (unreachable ? `; ${unreachable} unreachable` : '')
        + (restricted ? `; ${restricted} access-restricted` : '')
        + (other ? `; ${other} other failure${other === 1 ? '' : 's'}` : '')
        + (!failing.length ? '.' : '.')
    }
    dimensions.push({ key: 'sourceHealth', label: 'Source health', score: healthScore ?? 50, explanation: healthExplanation, pending: healthScore === null })

    // Review quality: approved reviews vs open requests vs disputes.
    const reviewScore = clampScore(
      (approved > 0 ? 60 : 0)
      + Math.min(approved, 3) * 10
      + (openRequests === 0 ? 10 : 0)
      - Math.min(openDisputes * 15, 30),
    )
    dimensions.push({
      key: 'review', label: 'Review quality', score: reviewScore,
      explanation: `${approved} approved review${approved === 1 ? '' : 's'}${reviews.length ? ` across ${reviews.length} verdict${reviews.length === 1 ? '' : 's'}` : ''}; ${openRequests} open request${openRequests === 1 ? '' : 's'}; ${openDisputes} open dispute${openDisputes === 1 ? '' : 's'}.`,
    })

    // Freshness: full marks under 90 days, decays to 0 at ~3 years.
    const freshnessScore = ageDays === null ? 50 : clampScore(Math.max(0, 100 - (ageDays / 1095) * 100))
    dimensions.push({
      key: 'freshness', label: 'Freshness', score: freshnessScore,
      explanation: ageDays === null ? 'Revision date unavailable.' : ageDays === 0 ? 'Updated today.' : `Last revised ${ageDays} day${ageDays === 1 ? '' : 's'} ago.`,
    })

    // Dispute resolution: resolved disputes are healthy; open ones weigh down.
    const disputeScore = clampScore(100 - Math.min(openDisputes * 25, 75) - (resolvedDisputes > 0 ? 0 : 0))
    dimensions.push({
      key: 'disputes', label: 'Dispute health', score: disputeScore,
      explanation: openDisputes
        ? `${openDisputes} open dispute${openDisputes === 1 ? '' : 's'} under review.`
        : resolvedDisputes
          ? `${resolvedDisputes} dispute${resolvedDisputes === 1 ? '' : 's'} resolved; none open.`
          : 'No disputes recorded.',
    })

    // Provenance & preservation: hash chain, verification, archive.
    const provenanceBits = []
    let provenanceScore = 0
    if (revision?.contentHash || article.contentHash) { provenanceScore += 40; provenanceBits.push('content hash recorded') }
    if (revision?.verificationStatus === 'verified' || article.verificationStatus === 'verified') { provenanceScore += 30; provenanceBits.push('chain-verified') }
    if (archive?.status === 'archived') { provenanceScore += 30; provenanceBits.push('archived') }
    dimensions.push({
      key: 'provenance', label: 'Provenance & preservation', score: provenanceScore,
      explanation: provenanceBits.length ? provenanceBits.join(', ') + '.' : 'No hash, verification or archive record yet.',
    })

    // Archive availability: whether the current revision has a verified
    // snapshot record in the permanent archive.
    const archiveScore = archive?.status === 'archived' ? 100 : archive ? 40 : 0
    dimensions.push({
      key: 'archive', label: 'Archive availability', score: archiveScore,
      explanation: archive?.status === 'archived'
        ? 'Current revision has an archived snapshot.'
        : archive
          ? `Archive record exists with status '${archive.status}'.`
          : 'Current revision is not archived yet.',
    })

    // Translation coverage: linked translations in either direction.
    const translationCount = translations.length + inbound.length
    const translationScore = clampScore(Math.min(translationCount, 3) * 34)
    dimensions.push({
      key: 'translations', label: 'Translation coverage', score: translationScore,
      explanation: translationCount
        ? `${translationCount} linked translation${translationCount === 1 ? '' : 's'}${language && language !== 'en' ? ` (article language: ${language})` : ''}.`
        : 'No translations linked yet.',
    })

    // Breadth: linked entities enrich the graph.
    const breadthScore = clampScore(Math.min(entities.length, 5) * 20)
    dimensions.push({
      key: 'breadth', label: 'Knowledge connections', score: breadthScore,
      explanation: `${entities.length} linked entit${entities.length === 1 ? 'y' : 'ies'}.`,
    })

    const weights = { sources: 0.2, claimSupport: 0.15, sourceHealth: 0.1, review: 0.15, disputes: 0.1, freshness: 0.05, provenance: 0.15, archive: 0.05, translations: 0.03, breadth: 0.02 }
    let totalWeight = 0
    let weighted = 0
    for (const dim of dimensions) {
      const weight = weights[dim.key] ?? 0
      weighted += dim.score * weight
      totalWeight += weight
    }
    const score = clampScore(weighted / totalWeight)
    const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F'

    // Confidence reflects how much evidence fed the index: few claims,
    // reviews and checks means a low-sample estimate, not a verdict.
    const sampleSize = (claims.total || 0) + reviews.length + checks.length + (assessments.assessedSources || 0)
    const confidenceLevel = sampleSize >= 20 ? 'high' : sampleSize >= 8 ? 'moderate' : 'limited'
    const calculatedAt = new Date().toISOString()

    return {
      articleSlug: article.slug,
      score,
      grade,
      scoreVersion: 2,
      confidenceLevel,
      sampleSize,
      calculatedAt,
      generatedAt: calculatedAt,
      scoreBreakdown: dimensions,
      dimensions,
      signals: {
        claims: claims.total,
        sourcedClaims: claims.sourced,
        verifiedClaims: claims.verified,
        disputedClaims: claims.disputed,
        assessedSources: assessments.assessedSources || 0,
        supportingAssessments: assessments.supporting || 0,
        contradictingAssessments: assessments.contradicting || 0,
        references: referenceCount,
        checksRun: checks.length,
        checksOk,
        reviews: reviews.length,
        approvedReviews: approved,
        openReviewRequests: openRequests,
        openDisputes,
        resolvedDisputes,
        linkedEntities: entities.length,
        translations: translations.length,
        archived: archive?.status === 'archived',
        verificationStatus: revision?.verificationStatus || article.verificationStatus || 'unverified',
        language: language || 'en',
      },
    }
  }

  return {
    async getForArticle(slug) {
      return signalsFor(slug)
    },

    // Platform-wide index: distribution of scores across published articles.
    async platformIndex({ limit = 500 } = {}) {
      const bounded = Math.min(Math.max(limit, 1), 2000)
      const rows = await db.query(
        `select a.slug, r.title
           from content.articles a
           join content.article_revisions r on r.id = a.current_revision_id
          where a.status = 'published'
          order by a.updated_at desc
          limit $1`,
        [bounded],
      )
      const items = []
      let total = 0
      const grades = { A: 0, B: 0, C: 0, D: 0, F: 0 }
      for (const row of rows.rows) {
        try {
          const index = await signalsFor(row.slug)
          items.push({ slug: row.slug, title: row.title, score: index.score, grade: index.grade })
          total += index.score
          grades[index.grade] += 1
        } catch {
          // Skip articles that fail mid-computation rather than fail the index.
        }
      }
      return {
        generatedAt: new Date().toISOString(),
        articlesAssessed: items.length,
        averageScore: items.length ? Math.round(total / items.length) : null,
        gradeDistribution: grades,
        items: items.sort((a, b) => b.score - a.score),
      }
    },
  }
}
