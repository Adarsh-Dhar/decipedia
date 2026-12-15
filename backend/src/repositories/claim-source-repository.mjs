// Claim sources and human support assessments: links a claim to the
// specific references/evidence that purportedly support it, and records
// reviewer verdicts on whether each source actually supports the claim.

export async function insertClaimSource(db, source) {
  const result = await db.query(
    `insert into content.claim_sources (claim_id, revision_id, reference_url, source_type, created_by_id)
     values ($1::uuid, $2::uuid, $3, $4, $5::uuid)
     on conflict (claim_id, reference_url, source_type) do nothing
     returning id`,
    [source.claimId, source.revisionId, source.referenceUrl, source.sourceType || 'reference',
     source.createdById || null],
  )
  if (result.rows[0]) return result.rows[0].id
  const existing = await db.query(
    `select id from content.claim_sources
      where claim_id = $1::uuid and reference_url = $2 and source_type = $3 limit 1`,
    [source.claimId, source.referenceUrl, source.sourceType || 'reference'],
  )
  return existing.rows[0]?.id || null
}

export async function insertClaimSources(db, sources) {
  const ids = []
  for (const source of sources) {
    const id = await insertClaimSource(db, source)
    if (id) ids.push(id)
  }
  return ids
}

const SOURCE_SELECT = `
  select s.id, s.claim_id as "claimId", s.revision_id as "revisionId",
         s.reference_url as "referenceUrl", s.source_type as "sourceType",
         s.created_at as "createdAt",
         c.username as "createdByUsername", c.name as "createdByName"
    from content.claim_sources s
    left join content.contributors c on c.id = s.created_by_id
`

export async function listClaimSourcesForClaims(db, claimIds) {
  if (!claimIds.length) return []
  const result = await db.query(
    `${SOURCE_SELECT} where s.claim_id = any($1::uuid[]) order by s.created_at, s.id`,
    [claimIds],
  )
  return result.rows
}

export async function getClaimSource(db, id) {
  const result = await db.query(`${SOURCE_SELECT} where s.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

// Insert an assessment and supersede the assessor's previous live verdict on
// the same source — earlier assessments are preserved, never deleted. Runs
// in a transaction when the pool handle is passed; a transaction client can
// be passed directly.
export async function insertClaimSourceAssessment(db, assessment) {
  const run = async (q) => {
    await q.query(
      `update content.claim_source_assessments
          set superseded_at = now()
        where claim_source_id = $1::uuid and assessor_id = $2::uuid and superseded_at is null`,
      [assessment.claimSourceId, assessment.assessorId],
    )
    const result = await q.query(
      `insert into content.claim_source_assessments
         (claim_source_id, claim_id, assessor_id, verdict, rationale)
       values ($1::uuid, $2::uuid, $3::uuid, $4, $5)
       returning id`,
      [assessment.claimSourceId, assessment.claimId, assessment.assessorId,
       assessment.verdict, assessment.rationale || null],
    )
    return result.rows[0]?.id || null
  }
  if (typeof db.withTransaction === 'function') {
    return db.withTransaction(run)
  }
  return run(db)
}

const ASSESSMENT_SELECT = `
  select a.id, a.claim_source_id as "claimSourceId", a.claim_id as "claimId",
         a.assessor_id as "assessorId", a.verdict, a.rationale,
         a.created_at as "createdAt", a.superseded_at as "supersededAt",
         c.username as "assessorUsername", c.name as "assessorName"
    from content.claim_source_assessments a
    left join content.contributors c on c.id = a.assessor_id
`

export async function listAssessmentsForClaims(db, claimIds, { includeSuperseded = true } = {}) {
  if (!claimIds.length) return []
  const result = await db.query(
    `${ASSESSMENT_SELECT}
      where a.claim_id = any($1::uuid[]) ${includeSuperseded ? '' : 'and a.superseded_at is null'}
      order by a.created_at desc, a.id desc`,
    [claimIds],
  )
  return result.rows
}

export async function listAssessmentsForSource(db, claimSourceId, { includeSuperseded = true } = {}) {
  const result = await db.query(
    `${ASSESSMENT_SELECT}
      where a.claim_source_id = $1::uuid ${includeSuperseded ? '' : 'and a.superseded_at is null'}
      order by a.created_at desc, a.id desc`,
    [claimSourceId],
  )
  return result.rows
}

export async function getLiveAssessmentByAssessor(db, claimSourceId, assessorId) {
  const result = await db.query(
    `${ASSESSMENT_SELECT}
      where a.claim_source_id = $1::uuid and a.assessor_id = $2::uuid and a.superseded_at is null
      limit 1`,
    [claimSourceId, assessorId],
  )
  return result.rows[0] || null
}

// --- Source-quality assessments ---------------------------------------------
// Independent of support verdicts: these rows assess the source itself
// (authority, primary/secondary material, peer review, methodology) and are
// the only input to the transparency index's source-reliability dimension.

const QUALITY_SELECT = `
  select q.id, q.claim_source_id as "claimSourceId", q.claim_id as "claimId",
         q.assessor_id as "assessorId",
         q.authority, q.source_kind as "sourceKind",
         q.peer_reviewed as "peerReviewed", q.methodology,
         q.rationale,
         q.created_at as "createdAt", q.superseded_at as "supersededAt",
         c.username as "assessorUsername", c.name as "assessorName"
    from content.source_quality_assessments q
    left join content.contributors c on c.id = q.assessor_id
`

// Insert a quality assessment and supersede the assessor's previous live
// one — same history-preserving pattern as support assessments.
export async function insertSourceQualityAssessment(db, assessment) {
  const run = async (q) => {
    await q.query(
      `update content.source_quality_assessments
          set superseded_at = now()
        where claim_source_id = $1::uuid and assessor_id = $2::uuid and superseded_at is null`,
      [assessment.claimSourceId, assessment.assessorId],
    )
    const result = await q.query(
      `insert into content.source_quality_assessments
         (claim_source_id, claim_id, assessor_id, authority, source_kind,
          peer_reviewed, methodology, rationale)
       values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8)
       returning id`,
      [assessment.claimSourceId, assessment.claimId, assessment.assessorId,
       assessment.authority || 'unknown', assessment.sourceKind || 'unknown',
       assessment.peerReviewed || 'unknown', assessment.methodology || 'unknown',
       assessment.rationale || null],
    )
    return result.rows[0]?.id || null
  }
  if (typeof db.withTransaction === 'function') {
    return db.withTransaction(run)
  }
  return run(db)
}

export async function getLiveQualityAssessmentByAssessor(db, claimSourceId, assessorId) {
  const result = await db.query(
    `${QUALITY_SELECT}
      where q.claim_source_id = $1::uuid and q.assessor_id = $2::uuid and q.superseded_at is null
      limit 1`,
    [claimSourceId, assessorId],
  )
  return result.rows[0] || null
}

export async function listQualityAssessmentsForClaims(db, claimIds, { includeSuperseded = true } = {}) {
  if (!claimIds.length) return []
  const result = await db.query(
    `${QUALITY_SELECT}
      where q.claim_id = any($1::uuid[]) ${includeSuperseded ? '' : 'and q.superseded_at is null'}
      order by q.created_at desc, q.id desc`,
    [claimIds],
  )
  return result.rows
}

// Latest live quality assessment per claim source for an article — the
// input to the transparency index's source-reliability dimension. Each
// source contributes exactly once (most recent live assessment wins).
export async function latestQualityAssessmentsForArticle(db, articleId) {
  const result = await db.query(
    `with latest as (
       select distinct on (q.claim_source_id)
              q.claim_source_id, q.claim_id, q.authority, q.source_kind,
              q.peer_reviewed, q.methodology
         from content.source_quality_assessments q
         join content.article_claims cl on cl.id = q.claim_id
        where cl.article_id = $1::uuid and cl.deleted_at is null and q.superseded_at is null
        order by q.claim_source_id, q.created_at desc, q.id desc
     )
     select claim_source_id as "claimSourceId", claim_id as "claimId",
            authority, source_kind as "sourceKind",
            peer_reviewed as "peerReviewed", methodology
       from latest`,
    [articleId],
  )
  return result.rows
}

// Aggregate live-assessment stats for an article's claims: how many claim
// sources have been formally assessed and how the latest verdicts split.
// Each claim source contributes exactly once — the most recent live
// assessment wins — so repeated assessments of the same source cannot
// inflate the support ratio.
export async function assessmentStatsForArticle(db, articleId) {
  const result = await db.query(
    `with latest as (
       select distinct on (a.claim_source_id)
              a.claim_source_id, a.claim_id, a.verdict
         from content.claim_source_assessments a
         join content.article_claims cl on cl.id = a.claim_id
        where cl.article_id = $1::uuid and cl.deleted_at is null and a.superseded_at is null
        order by a.claim_source_id, a.created_at desc, a.id desc
     )
     select count(*)::int as "assessedSources",
            count(distinct claim_id)::int as "assessedClaims",
            count(*) filter (where verdict = 'supports')::int as supports,
            count(*) filter (where verdict = 'partially_supports')::int as "partialSupports",
            count(*) filter (where verdict = 'supports' or verdict = 'partially_supports')::int as supporting,
            count(*) filter (where verdict = 'contradicts')::int as contradicting,
            count(*) filter (where verdict = 'not_relevant')::int as "notRelevant",
            count(*) filter (where verdict = 'quality_concern')::int as "qualityConcerns"
       from latest`,
    [articleId],
  )
  return result.rows[0] || {}
}

// Latest availability check per URL on a revision (from reference_checks) —
// distinct from support assessments: reachability never implies truth.
export async function listChecksForRevisionUrls(db, revisionId, urls) {
  if (!urls.length) return []
  const result = await db.query(
    `select url, status, http_status as "httpStatus", checked_at as "checkedAt"
       from content.reference_checks
      where revision_id = $1::uuid and url = any($2::text[])`,
    [revisionId, urls],
  )
  return result.rows
}
