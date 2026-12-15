import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById, listRevisionAuthorIds } from '../repositories/revision-repository.mjs'
import { countClaimsForArticle, listClaimsForArticle } from '../repositories/claim-repository.mjs'
import { listChecksForArticle } from '../repositories/reference-repository.mjs'
import { listReviewRequestsForArticle, listReviewsForRequests, reviewStatsForContributors } from '../repositories/review-repository.mjs'
import { listDisputesForArticle } from '../repositories/dispute-repository.mjs'
import { listEntitiesForArticle } from '../repositories/entity-repository.mjs'
import { listTranslationsForArticle, listTranslationsPointingTo, getArticleLanguage } from '../repositories/translation-repository.mjs'
import { getArchiveRecordForRevision } from '../repositories/archive-repository.mjs'
import { assessmentStatsForArticle, latestQualityAssessmentsForArticle } from '../repositories/claim-source-repository.mjs'
import { outcomeStatsForContributors, reviewOutcomeStatsForContributors } from '../repositories/reputation-repository.mjs'
import { listQualificationsForTopic } from '../repositories/qualification-repository.mjs'
import { notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const SOURCE_OK = new Set(['reachable', 'redirected'])

// Minimum formal assessments before claim-support scores are reported —
// below this the estimate is treated as pending evidence, not a verdict.
const MIN_ASSESSMENTS = 3

// v4 dimension weights. Dimensions with no evidence (score null) are
// excluded and the remaining weights are renormalized, so missing data
// never contributes an arbitrary midpoint to the overall score.
const DIMENSION_WEIGHTS = {
  sources: 0.13,
  claimSupport: 0.13,
  sourceReliability: 0.09,
  sourceHealth: 0.09,
  review: 0.11,
  reviewerReliability: 0.07,
  contributorReliability: 0.07,
  disputes: 0.07,
  freshness: 0.04,
  provenance: 0.12,
  archive: 0.04,
  translations: 0.03,
  breadth: 0.01,
}

// Source-quality dimension values → 0-1 scores. 'unknown' is never scored;
// it is excluded from that source's mean so missing data does not drag the
// estimate toward an arbitrary midpoint. A source's quality score is the
// mean of its assessed dimensions; the article's source-reliability score
// is the mean across quality-assessed sources — each source weighs equally
// and no source is counted in two dimensions.
const QUALITY_DIMENSION_SCORES = {
  authority: { high: 1.0, medium: 0.6, low: 0.2 },
  sourceKind: { primary: 1.0, secondary: 0.7, tertiary: 0.4 },
  peerReviewed: { yes: 1.0, no: 0.5 },
  methodology: { rigorous: 1.0, adequate: 0.7, weak: 0.3 },
}

function sourceQualityScore(row) {
  const values = []
  for (const [field, scores] of Object.entries(QUALITY_DIMENSION_SCORES)) {
    const score = scores[row[field]]
    if (score !== undefined) values.push(score)
  }
  if (!values.length) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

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
// weighted mean over dimensions that have evidence — pending dimensions are
// excluded and weights renormalized. Nothing here is a black box: each
// component lists the signals that produced it.
export function createTransparencyService(db) {
  async function signalsFor(slug) {
    const article = await getArticleBySlug(db, slug)
    if (!article) throw notFound('The requested article does not exist.')
    const revision = await getRevisionById(db, article.id, article.revisionId)

    const [claims, claimRows, checks, requests, disputes, entities, translations, inbound, archive, language, assessments, qualityAssessments, authorIds] = await Promise.all([
      countClaimsForArticle(db, article.id),
      listClaimsForArticle(db, article.id, { limit: 500 }),
      listChecksForArticle(db, article.id, { revisionId: article.revisionId }),
      listReviewRequestsForArticle(db, article.id),
      listDisputesForArticle(db, article.id),
      listEntitiesForArticle(db, article.id),
      listTranslationsForArticle(db, article.id),
      listTranslationsPointingTo(db, article.id),
      getArchiveRecordForRevision(db, article.revisionId),
      getArticleLanguage(db, article.id),
      assessmentStatsForArticle(db, article.id),
      latestQualityAssessmentsForArticle(db, article.id),
      listRevisionAuthorIds(db, article.id),
    ])
    const reviews = await listReviewsForRequests(db, requests.map((row) => row.id))

    // People signals feed the reviewer- and contributor-reliability
    // dimensions: reviewers are the contributors who cast verdicts on this
    // article's requests; contributors are the revision authors and claim
    // recorders associated with the article.
    const reviewerIds = [...new Set(reviews.map((review) => review.reviewerContributorId).filter(Boolean))]
    const contributorIds = [...new Set([
      ...authorIds,
      revision?.authorId,
      ...claimRows.map((row) => row.createdById),
    ].filter(Boolean))]
    const [reviewStats, reviewOutcomes, outcomeStats, topicQualifications] = await Promise.all([
      reviewStatsForContributors(db, reviewerIds),
      reviewOutcomeStatsForContributors(db, reviewerIds),
      outcomeStatsForContributors(db, contributorIds),
      listQualificationsForTopic(db, reviewerIds, revision?.topicId || null),
    ])
    const reviewOutcomeById = new Map(reviewOutcomes.map((row) => [row.contributorId, row]))
    const outcomeById = new Map(outcomeStats.map((row) => [row.contributorId, row]))
    const qualificationById = new Map(topicQualifications.map((row) => [row.contributorId, row.status]))

    const referenceCount = (revision?.referenceUrls || article.referenceUrls || []).length
    const contentChars = String(revision?.content || article.content || '').length
    const checksOk = checks.filter((check) => SOURCE_OK.has(check.status)).length

    const approved = reviews.filter((review) => review.verdict === 'approved').length
    const openRequests = requests.filter((request) => request.status === 'open').length
    const openDisputes = disputes.filter((dispute) => dispute.status === 'open').length
    const resolvedDisputes = disputes.filter((dispute) => dispute.status !== 'open' && dispute.status !== 'withdrawn').length

    const ageDays = daysSince(revision?.revisionCreatedAt || article.updatedAt)

    // --- Dimension scores -------------------------------------------------
    // score === null means insufficient evidence: the dimension is excluded
    // from the weighted mean rather than scored at an arbitrary midpoint.
    const dimensions = []
    const push = (key, label, score, explanation, extra = {}) => {
      dimensions.push({
        key,
        label,
        score,
        weight: DIMENSION_WEIGHTS[key] ?? 0,
        explanation,
        pending: score === null,
        ...extra,
      })
    }

    // Source coverage: explicit claim_sources relationships first (a claim
    // backed only by evidence_urls still counts as sourced), then reference
    // density as an estimate when no claims exist yet.
    let sourceScore
    let sourceExplanation
    let sourceEstimated = false
    if (claims.total > 0) {
      const ratio = claims.sourced / claims.total
      sourceScore = clampScore(ratio * 100)
      sourceExplanation = `${claims.sourced} of ${claims.total} recorded claims cite at least one source${claims.verified ? `; ${claims.verified} verified` : ''}${claims.disputed ? `; ${claims.disputed} disputed` : ''}.`
    } else {
      sourceEstimated = true
      const density = contentChars > 0 ? referenceCount / Math.max(1, contentChars / 4000) : 0
      sourceScore = clampScore(Math.min(1, density) * 100)
      sourceExplanation = referenceCount
        ? `${referenceCount} reference${referenceCount === 1 ? '' : 's'} listed; no claim-level mappings recorded yet.`
        : 'No references listed and no claim mappings recorded.'
    }
    push('sources', 'Source coverage', sourceScore, sourceExplanation, {
      sampleSize: claims.total,
      estimated: sourceEstimated,
    })

    // Claim support: full support counts 1.0, partial support 0.5 —
    // 'supports' and 'partially_supports' are deliberately not equivalent.
    // not_relevant and quality_concern are reported separately and count as
    // non-support. Too few assessments means pending, not a low score.
    const assessedSources = assessments.assessedSources || 0
    const supports = assessments.supports || 0
    const partialSupports = assessments.partialSupports || 0
    const contradicting = assessments.contradicting || 0
    const notRelevant = assessments.notRelevant || 0
    const qualityConcerns = assessments.qualityConcerns || 0
    let claimSupportScore = null
    let claimSupportExplanation = 'No formal source-support assessments recorded yet.'
    if (assessedSources > 0) {
      const supportUnits = supports + partialSupports * 0.5
      claimSupportScore = assessedSources >= MIN_ASSESSMENTS
        ? clampScore((supportUnits / assessedSources) * 100)
        : null
      claimSupportExplanation = `${supports} source${supports === 1 ? '' : 's'} fully support${supports === 1 ? 's' : ''} their claims, ${partialSupports} partially support${partialSupports === 1 ? 's' : ''}, across ${assessedSources} assessed source${assessedSources === 1 ? '' : 's'} on ${assessments.assessedClaims} claim${assessments.assessedClaims === 1 ? '' : 's'}`
        + (contradicting ? `; ${contradicting} contradict` : '')
        + (notRelevant ? `; ${notRelevant} not relevant` : '')
        + (qualityConcerns ? `; ${qualityConcerns} flagged for quality` : '')
        + '.'
      if (claimSupportScore === null) {
        claimSupportExplanation += ` Limited evidence — ${assessedSources} of ${MIN_ASSESSMENTS}+ assessments needed for a reliable score.`
      }
    }
    push('claimSupport', 'Claim support', claimSupportScore, claimSupportExplanation, {
      sampleSize: assessedSources,
    })

    // Source reliability: quality of the assessed sources themselves,
    // scored from independent source-quality assessments (authority,
    // primary vs secondary material, peer-review status, methodology) —
    // never from claim-support verdicts. A reliable source that
    // contradicts a claim is still reliable; claim support stays its own
    // dimension above and the two never share inputs.
    const qualityScored = qualityAssessments
      .map((row) => ({ row, score: sourceQualityScore(row) }))
      .filter((entry) => entry.score !== null)
    const qualityAssessedSources = qualityScored.length
    let sourceReliabilityScore = null
    let sourceReliabilityExplanation = 'No formal source-quality assessments recorded yet.'
    if (qualityAssessments.length > 0) {
      const authoritative = qualityAssessments.filter((row) => row.authority === 'high').length
      const primary = qualityAssessments.filter((row) => row.sourceKind === 'primary').length
      const peerReviewed = qualityAssessments.filter((row) => row.peerReviewed === 'yes').length
      sourceReliabilityScore = qualityAssessedSources >= MIN_ASSESSMENTS
        ? clampScore((qualityScored.reduce((sum, entry) => sum + entry.score, 0) / qualityScored.length) * 100)
        : null
      sourceReliabilityExplanation = `${qualityAssessedSources} source${qualityAssessedSources === 1 ? '' : 's'} formally assessed for quality`
        + ` (${authoritative} high-authority, ${primary} primary, ${peerReviewed} peer-reviewed` +
        (qualityAssessments.length - qualityAssessedSources ? `; ${qualityAssessments.length - qualityAssessedSources} with all dimensions unknown` : '') + ').'
      if (sourceReliabilityScore === null) {
        sourceReliabilityExplanation += ` Limited evidence — ${qualityAssessedSources} of ${MIN_ASSESSMENTS}+ assessments needed.`
      }
    }
    push('sourceReliability', 'Source reliability', sourceReliabilityScore, sourceReliabilityExplanation, {
      sampleSize: qualityAssessedSources,
    })

    // Reference health: share of checked sources that resolve. Reliability
    // is reported by failure kind — unreachable links, access-restricted
    // sources (paywall/forbidden/rate-limit) and other errors are distinct
    // signals, not one undifferentiated "broken" bucket. Unchecked sources
    // are pending, not assumed healthy.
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
    push('sourceHealth', 'Source health', healthScore, healthExplanation, {
      sampleSize: checks.length,
    })

    // Review quality: approved reviews vs open requests vs disputes. With
    // no review verdicts on record there is no evidence — pending, excluded.
    let reviewScore = null
    let reviewExplanation = 'No review verdicts recorded yet.'
    if (reviews.length > 0) {
      reviewScore = clampScore(
        (approved > 0 ? 60 : 0)
        + Math.min(approved, 3) * 10
        + (openRequests === 0 ? 10 : 0)
        - Math.min(openDisputes * 15, 30),
      )
      reviewExplanation = `${approved} approved review${approved === 1 ? '' : 's'} across ${reviews.length} verdict${reviews.length === 1 ? '' : 's'}; ${openRequests} open request${openRequests === 1 ? '' : 's'}; ${openDisputes} open dispute${openDisputes === 1 ? '' : 's'}.`
    }
    push('review', 'Review quality', reviewScore, reviewExplanation, {
      sampleSize: reviews.length,
    })

    // Reviewer reliability: grounded in what reviewers' verdicts actually
    // did — validated review outcomes (non-invalidated article_review
    // reputation events) versus overturned decisions (invalidated events).
    // Qualification and review volume are context, not the score: a
    // qualified reviewer with many overturned verdicts scores below an
    // unqualified reviewer whose decisions held up.
    let reviewerScore = null
    let reviewerExplanation = 'No review verdicts recorded yet.'
    if (reviewerIds.length > 0) {
      const qualified = reviewerIds.filter((id) => qualificationById.get(id) === 'approved').length
      const reviewerScores = reviewerIds.map((id) => {
        const outcomes = reviewOutcomeById.get(id)
        const valid = outcomes?.validReviewEvents || 0
        const overturned = outcomes?.overturnedEvents || 0
        let score = 50
        if (qualificationById.get(id) === 'approved') score += 10
        else if (qualificationById.get(id)) score += 3
        score += Math.min(valid, 10) * 3
        score -= Math.min(overturned * 15, 45)
        return clampScore(score)
      })
      reviewerScore = clampScore(reviewerScores.reduce((sum, value) => sum + value, 0) / reviewerScores.length)
      const totalReviewHistory = reviewStats.reduce((sum, row) => sum + (row.totalReviews || 0), 0)
      const totalValidated = reviewerIds.reduce((sum, id) => sum + (reviewOutcomeById.get(id)?.validReviewEvents || 0), 0)
      const totalOverturned = reviewerIds.reduce((sum, id) => sum + (reviewOutcomeById.get(id)?.overturnedEvents || 0), 0)
      reviewerExplanation = `${reviewerIds.length} reviewer${reviewerIds.length === 1 ? '' : 's'}; ${qualified} hold${qualified === 1 ? 's' : ''} an approved qualification for this topic; ${totalValidated} validated review outcome${totalValidated === 1 ? '' : 's'}; ${totalOverturned} overturned decision${totalOverturned === 1 ? '' : 's'}; ${totalReviewHistory} review verdict${totalReviewHistory === 1 ? '' : 's'} on record.`
    }
    push('reviewerReliability', 'Reviewer reliability', reviewerScore, reviewerExplanation, {
      sampleSize: reviewerIds.length,
    })

    // Contributor reliability: validated contribution outcomes (accepted
    // corrections, verified contributions, accepted proposals,
    // peer-reviewed improvements) minus invalidated events — never raw
    // edit counts. Contributors with no recorded outcomes are excluded.
    let contributorScore = null
    let contributorExplanation = 'No contributor outcome records for this article.'
    const contributorsWithEvidence = contributorIds
      .map((id) => outcomeById.get(id))
      .filter((row) => row && (row.validEvents + row.invalidatedEvents) > 0)
    if (contributorsWithEvidence.length > 0) {
      const scores = contributorsWithEvidence.map((row) => clampScore(
        40
        + Math.min(row.validEvents, 10) * 4
        + Math.min(row.validatedOutcomes, 5) * 4
        - Math.min(row.invalidatedEvents * 12, 40),
      ))
      contributorScore = clampScore(scores.reduce((sum, value) => sum + value, 0) / scores.length)
      const totalValidated = contributorsWithEvidence.reduce((sum, row) => sum + row.validatedOutcomes, 0)
      const totalInvalidated = contributorsWithEvidence.reduce((sum, row) => sum + row.invalidatedEvents, 0)
      contributorExplanation = `${contributorsWithEvidence.length} of ${contributorIds.length} associated contributor${contributorIds.length === 1 ? '' : 's'} have outcome records; ${totalValidated} validated contribution outcome${totalValidated === 1 ? '' : 's'}; ${totalInvalidated} invalidated event${totalInvalidated === 1 ? '' : 's'}.`
    }
    push('contributorReliability', 'Contributor reliability', contributorScore, contributorExplanation, {
      sampleSize: contributorsWithEvidence.length,
    })

    // Dispute resolution: resolved disputes are healthy; open ones weigh down.
    const disputeScore = clampScore(100 - Math.min(openDisputes * 25, 75))
    push('disputes', 'Dispute health', disputeScore,
      openDisputes
        ? `${openDisputes} open dispute${openDisputes === 1 ? '' : 's'} under review.`
        : resolvedDisputes
          ? `${resolvedDisputes} dispute${resolvedDisputes === 1 ? '' : 's'} resolved; none open.`
          : 'No disputes recorded.',
      { sampleSize: disputes.length })

    // Freshness: full marks under ~3 years, decays to 0. Unknown revision
    // date is pending — not assumed fresh or stale.
    const freshnessScore = ageDays === null ? null : clampScore(Math.max(0, 100 - (ageDays / 1095) * 100))
    push('freshness', 'Freshness', freshnessScore,
      ageDays === null ? 'Revision date unavailable.' : ageDays === 0 ? 'Updated today.' : `Last revised ${ageDays} day${ageDays === 1 ? '' : 's'} ago.`)

    // Provenance & preservation: hash chain, verification, archive.
    const provenanceBits = []
    let provenanceScore = 0
    if (revision?.contentHash || article.contentHash) { provenanceScore += 40; provenanceBits.push('content hash recorded') }
    if (revision?.verificationStatus === 'verified' || article.verificationStatus === 'verified') { provenanceScore += 30; provenanceBits.push('chain-verified') }
    if (archive?.status === 'archived') { provenanceScore += 30; provenanceBits.push('archived') }
    push('provenance', 'Provenance & preservation', provenanceScore,
      provenanceBits.length ? provenanceBits.join(', ') + '.' : 'No hash, verification or archive record yet.')

    // Archive availability: whether the current revision has a verified
    // snapshot record in the permanent archive.
    const archiveScore = archive?.status === 'archived' ? 100 : archive ? 40 : 0
    push('archive', 'Archive availability', archiveScore,
      archive?.status === 'archived'
        ? 'Current revision has an archived snapshot.'
        : archive
          ? `Archive record exists with status '${archive.status}'.`
          : 'Current revision is not archived yet.')

    // Translation coverage: linked translations in either direction.
    const translationCount = translations.length + inbound.length
    const translationScore = clampScore(Math.min(translationCount, 3) * 34)
    push('translations', 'Translation coverage', translationScore,
      translationCount
        ? `${translationCount} linked translation${translationCount === 1 ? '' : 's'}${language && language !== 'en' ? ` (article language: ${language})` : ''}.`
        : 'No translations linked yet.',
      { sampleSize: translationCount })

    // Breadth: linked entities enrich the graph.
    const breadthScore = clampScore(Math.min(entities.length, 5) * 20)
    push('breadth', 'Knowledge connections', breadthScore,
      `${entities.length} linked entit${entities.length === 1 ? 'y' : 'ies'}.`,
      { sampleSize: entities.length })

    // Weighted mean over scored dimensions only; pending dimensions are
    // excluded and their weights renormalized across what remains.
    let totalWeight = 0
    let weighted = 0
    for (const dim of dimensions) {
      if (dim.score === null) continue
      weighted += dim.score * dim.weight
      totalWeight += dim.weight
    }
    const score = totalWeight > 0 ? clampScore(weighted / totalWeight) : 0
    const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F'
    const pendingDimensions = dimensions.filter((dim) => dim.score === null).map((dim) => dim.key)

    // Confidence reflects how much evidence fed the index: few claims,
    // reviews, checks and assessments means a low-sample estimate.
    const sampleSize = (claims.total || 0) + reviews.length + checks.length + (assessments.assessedSources || 0)
      + qualityAssessedSources + reviewerIds.length + contributorsWithEvidence.length
    const confidenceLevel = sampleSize >= 20 ? 'high' : sampleSize >= 8 ? 'moderate' : 'limited'
    const calculatedAt = new Date().toISOString()

    return {
      articleSlug: article.slug,
      score,
      grade,
      scoreVersion: 4,
      confidenceLevel,
      sampleSize,
      pendingDimensions,
      insufficientEvidence: pendingDimensions.length > 0,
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
        qualityAssessedSources,
        supportingAssessments: assessments.supporting || 0,
        partialSupportAssessments: partialSupports,
        contradictingAssessments: assessments.contradicting || 0,
        notRelevantAssessments: notRelevant,
        qualityConcernAssessments: qualityConcerns,
        reviewers: reviewerIds.length,
        contributorsWithOutcomes: contributorsWithEvidence.length,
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
