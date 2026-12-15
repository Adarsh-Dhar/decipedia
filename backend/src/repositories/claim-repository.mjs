// Article claims: explicit mappings between a factual claim in a published
// revision and the references that support it.

const CLAIM_SELECT = `
  select
    cl.id,
    cl.article_id as "articleId",
    a.slug as "articleSlug",
    cl.revision_id as "revisionId",
    r.revision_number as "revisionNumber",
    cl.claim_text as "claimText",
    cl.reference_index as "referenceIndex",
    cl.evidence_urls as "evidenceUrls",
    cl.status,
    cl.created_by_id as "createdById",
    cl.deleted_at as "deletedAt",
    cl.deleted_by_id as "deletedById",
    cl.created_at as "createdAt",
    cl.updated_at as "updatedAt",
    cb.username as "createdByUsername",
    cb.name as "createdByName"
  from content.article_claims cl
  join content.articles a on a.id = cl.article_id
  join content.article_revisions r on r.id = cl.revision_id
  left join content.contributors cb on cb.id = cl.created_by_id
`

export async function insertClaim(db, claim) {
  const result = await db.query(
    `insert into content.article_claims
       (article_id, revision_id, claim_text, reference_index, evidence_urls, created_by_id)
     values ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid)
     returning id`,
    [claim.articleId, claim.revisionId, claim.claimText, claim.referenceIndex ?? null,
     claim.evidenceUrls || [], claim.createdById || null],
  )
  return result.rows[0]?.id || null
}

export async function getClaim(db, id) {
  const result = await db.query(`${CLAIM_SELECT} where cl.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function listClaimsForArticle(db, articleId, { status, limit = 200, includeDeleted = false } = {}) {
  const clauses = ['cl.article_id = $1::uuid']
  const params = [articleId]
  if (!includeDeleted) clauses.push('cl.deleted_at is null')
  if (status) { params.push(status); clauses.push(`cl.status = $${params.length}`) }
  params.push(limit)
  const result = await db.query(
    `${CLAIM_SELECT} where ${clauses.join(' and ')}
     order by cl.created_at desc, cl.id desc limit $${params.length}`,
    params,
  )
  return result.rows
}

export async function listClaimsForRevision(db, revisionId, { includeDeleted = false } = {}) {
  const result = await db.query(
    `${CLAIM_SELECT} where cl.revision_id = $1::uuid${includeDeleted ? '' : ' and cl.deleted_at is null'} order by cl.created_at, cl.id`,
    [revisionId],
  )
  return result.rows
}

// Status transitions are always recorded through recordClaimStatusChange so
// every update carries an immutable claim_status_events row in the same call.
export async function setClaimStatus(db, { id, status }) {
  const result = await db.query(
    `update content.article_claims
        set status = $2, updated_at = now()
      where id = $1::uuid and status <> $2
      returning id, status`,
    [id, status],
  )
  return result.rows[0] || null
}

export async function insertClaimStatusEvent(db, event) {
  const result = await db.query(
    `insert into content.claim_status_events
       (claim_id, from_status, to_status, reason, evidence_urls, actor_id, actor_username, actor_name, source)
     values ($1::uuid, $2, $3, $4, $5, $6::uuid, $7, $8, $9)
     returning id`,
    [event.claimId, event.fromStatus, event.toStatus, event.reason || null,
     event.evidenceUrls || [], event.actorId || null,
     event.actorUsername || null, event.actorName || null, event.source || 'reviewer'],
  )
  return result.rows[0]?.id || null
}

export async function listClaimStatusEvents(db, claimId, { limit = 100 } = {}) {
  const result = await db.query(
    `select e.id, e.claim_id as "claimId", e.from_status as "fromStatus",
            e.to_status as "toStatus", e.reason, e.evidence_urls as "evidenceUrls",
            e.source, e.created_at as "createdAt",
            coalesce(c.username, e.actor_username) as "actorUsername",
            coalesce(c.name, e.actor_name) as "actorName"
       from content.claim_status_events e
       left join content.contributors c on c.id = e.actor_id
      where e.claim_id = $1::uuid
      order by e.created_at asc, e.id asc
      limit $2`,
    [claimId, limit],
  )
  return result.rows
}

export async function findOpenDisputeForClaim(db, { revisionId, claimText }) {
  const result = await db.query(
    `select id from content.claim_disputes
      where revision_id = $1::uuid and status = 'open'
        and lower(btrim(claim_text)) = lower(btrim($2))
      limit 1`,
    [revisionId, claimText],
  )
  return result.rows[0] || null
}

// Soft delete: the claim row and its immutable status history are retained
// for audit; only the contributor who recorded it may remove it, and only
// while it has no recorded decisions.
export async function deleteClaim(db, { id, contributorId }) {
  const result = await db.query(
    `update content.article_claims
        set deleted_at = now(), deleted_by_id = $2::uuid, updated_at = now()
      where id = $1::uuid and created_by_id = $2::uuid and deleted_at is null
        and not exists (select 1 from content.claim_status_events e where e.claim_id = article_claims.id)
      returning id`,
    [id, contributorId],
  )
  return result.rows[0] || null
}

export async function listClaimsForContributor(db, contributorId, { limit = 100 } = {}) {
  const result = await db.query(
    `${CLAIM_SELECT}
     where cl.created_by_id = $1::uuid and cl.deleted_at is null
     order by cl.created_at desc, cl.id desc
     limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

// Row lock for transactional claim decisions.
export async function getClaimForUpdate(db, id) {
  const result = await db.query(
    `${CLAIM_SELECT} where cl.id = $1::uuid for update of cl`,
    [id],
  )
  return result.rows[0] || null
}

export async function countClaimsForArticle(db, articleId) {
  const result = await db.query(
    `select count(*)::int as total,
            count(*) filter (where status = 'active')::int as active,
            count(*) filter (where status = 'verified')::int as verified,
            count(*) filter (where status = 'disputed')::int as disputed,
            count(*) filter (where exists (
              select 1 from content.claim_sources cs
               where cs.claim_id = article_claims.id
                 and cs.reference_url is not null
            ))::int as sourced
       from content.article_claims where article_id = $1::uuid and deleted_at is null`,
    [articleId],
  )
  return result.rows[0] || { total: 0, active: 0, verified: 0, disputed: 0, sourced: 0 }
}
