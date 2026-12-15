const DISPUTE_SELECT = `
  select
    d.id,
    d.article_id as "articleId",
    d.revision_id as "revisionId",
    d.reporter_id as "reporterId",
    d.claim_text as "claimText",
    d.reason,
    d.evidence_urls as "evidenceUrls",
    d.status,
    d.resolution_note as "resolutionNote",
    d.resolved_by_id as "resolvedById",
    d.resolved_at as "resolvedAt",
    d.correction_proposal_id as "correctionProposalId",
    d.claim_id as "claimId",
    d.created_at as "createdAt",
    d.updated_at as "updatedAt",
    a.slug as "articleSlug",
    rv.revision_number as "revisionNumber",
    rc.username as "reporterUsername",
    rc.name as "reporterName",
    rc.owner_address as "reporterAddress",
    rs.username as "resolvedByUsername",
    rs.name as "resolvedByName"
  from content.claim_disputes d
  join content.articles a on a.id = d.article_id
  join content.article_revisions rv on rv.id = d.revision_id
  left join content.contributors rc on rc.id = d.reporter_id
  left join content.contributors rs on rs.id = d.resolved_by_id
`

const RETRACTION_SELECT = `
  select
    t.id,
    t.article_id as "articleId",
    t.revision_id as "revisionId",
    t.retracted_by_id as "retractedById",
    t.reason,
    t.created_at as "createdAt",
    t.withdrawn_at as "withdrawnAt",
    a.slug as "articleSlug",
    rv.revision_number as "revisionNumber",
    c.username as "retractedByUsername",
    c.name as "retractedByName"
  from content.article_retractions t
  join content.articles a on a.id = t.article_id
  left join content.article_revisions rv on rv.id = t.revision_id
  left join content.contributors c on c.id = t.retracted_by_id
`

export async function insertDispute(db, dispute) {
  const result = await db.query(
    `insert into content.claim_disputes
       (article_id, revision_id, reporter_id, claim_text, claim_id, reason, evidence_urls)
     values ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6, $7)
     returning id`,
    [dispute.articleId, dispute.revisionId, dispute.reporterId, dispute.claimText,
     dispute.claimId || null, dispute.reason, dispute.evidenceUrls || []],
  )
  return result.rows[0].id
}

export async function getDispute(db, id) {
  const result = await db.query(`${DISPUTE_SELECT} where d.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function getDisputeForUpdate(db, id) {
  const result = await db.query(`${DISPUTE_SELECT} where d.id = $1::uuid for update of d`, [id])
  return result.rows[0] || null
}

export async function listDisputesForArticle(db, articleId, { limit = 100 } = {}) {
  const result = await db.query(
    `${DISPUTE_SELECT} where d.article_id = $1::uuid order by d.created_at desc, d.id desc limit $2`,
    [articleId, limit],
  )
  return result.rows
}

export async function listDisputesByReporter(db, contributorId, { limit = 50 } = {}) {
  const result = await db.query(
    `${DISPUTE_SELECT} where d.reporter_id = $1::uuid order by d.created_at desc, d.id desc limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

export async function updateDisputeStatus(db, id, { status, resolutionNote = null, resolvedById = null, correctionProposalId = null }) {
  const result = await db.query(
    `update content.claim_disputes
        set status = $2,
            resolution_note = $3,
            resolved_by_id = $4::uuid,
            resolved_at = case when $2 in ('accepted', 'rejected') then now() else resolved_at end,
            correction_proposal_id = coalesce($5::uuid, correction_proposal_id),
            updated_at = now()
      where id = $1::uuid and status = 'open'
      returning id, status`,
    [id, status, resolutionNote, resolvedById, correctionProposalId],
  )
  return result.rows[0] || null
}

export async function insertRetraction(db, { articleId, revisionId, retractedById, reason }) {
  const result = await db.query(
    `insert into content.article_retractions (article_id, revision_id, retracted_by_id, reason)
     values ($1::uuid, $2::uuid, $3::uuid, $4)
     returning id`,
    [articleId, revisionId, retractedById, reason],
  )
  return result.rows[0].id
}

export async function getActiveRetraction(db, articleId, revisionId = null) {
  const result = await db.query(
    `${RETRACTION_SELECT}
      where t.article_id = $1::uuid and t.withdrawn_at is null
        and t.revision_id is not distinct from $2::uuid
      order by t.created_at desc limit 1`,
    [articleId, revisionId],
  )
  return result.rows[0] || null
}

export async function listRetractionsForArticle(db, articleId, { limit = 50 } = {}) {
  const result = await db.query(
    `${RETRACTION_SELECT} where t.article_id = $1::uuid order by t.created_at desc limit $2`,
    [articleId, limit],
  )
  return result.rows
}

export async function withdrawRetraction(db, id) {
  const result = await db.query(
    `update content.article_retractions set withdrawn_at = now()
      where id = $1::uuid and withdrawn_at is null returning id`,
    [id],
  )
  return result.rows[0] || null
}
