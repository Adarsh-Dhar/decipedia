const PROPOSAL_SELECT = `
  select
    p.id,
    p.article_id as "articleId",
    p.base_revision_id as "baseRevisionId",
    p.proposer_id as "proposerId",
    p.origin,
    p.source_article_id as "sourceArticleId",
    p.source_revision_id as "sourceRevisionId",
    p.title,
    p.summary,
    p.topic,
    p.tags,
    p.content,
    p.reference_urls as "referenceUrls",
    p.rationale,
    p.content_hash as "contentHash",
    p.status,
    p.review_hash as "reviewHash",
    p.merged_revision_id as "mergedRevisionId",
    p.merged_by_id as "mergedById",
    p.merged_at as "mergedAt",
    p.created_at as "createdAt",
    p.updated_at as "updatedAt",
    a.slug as "articleSlug",
    a.current_revision_id as "articleCurrentRevisionId",
    br.content_hash as "baseContentHash",
    br.revision_number as "baseRevisionNumber",
    pc.username as "proposerUsername",
    pc.name as "proposerName",
    pc.owner_address as "proposerAddress"
  from content.edit_proposals p
  join content.articles a on a.id = p.article_id
  join content.article_revisions br on br.id = p.base_revision_id
  left join content.contributors pc on pc.id = p.proposer_id
`

const REVIEW_SELECT = `
  select
    r.id,
    r.proposal_id as "proposalId",
    r.reviewer_id as "reviewerId",
    r.verdict,
    r.body,
    r.accuracy_ok as "accuracyOk",
    r.sources_ok as "sourcesOk",
    r.quality_ok as "qualityOk",
    r.created_at as "createdAt",
    r.updated_at as "updatedAt",
    c.username as "reviewerUsername",
    c.name as "reviewerName",
    c.owner_address as "reviewerAddress"
  from content.proposal_reviews r
  left join content.contributors c on c.id = r.reviewer_id
`

export async function insertProposal(db, proposal) {
  const result = await db.query(
    `insert into content.edit_proposals
       (article_id, base_revision_id, proposer_id, origin, source_article_id, source_revision_id,
        title, summary, topic, tags, content, reference_urls, rationale, content_hash)
     values ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid, $7, $8, $9, $10, $11, $12, $13, $14)
     returning id`,
    [
      proposal.articleId,
      proposal.baseRevisionId,
      proposal.proposerId,
      proposal.origin || 'human',
      proposal.sourceArticleId || null,
      proposal.sourceRevisionId || null,
      proposal.title,
      proposal.summary || '',
      proposal.topic,
      proposal.tags || [],
      proposal.content,
      proposal.referenceUrls || [],
      proposal.rationale || '',
      proposal.contentHash,
    ],
  )
  return result.rows[0].id
}

export async function getProposal(db, id) {
  const result = await db.query(`${PROPOSAL_SELECT} where p.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function listProposalsForArticle(db, articleId, { limit = 50 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT} where p.article_id = $1::uuid order by p.created_at desc, p.id desc limit $2`,
    [articleId, limit],
  )
  return result.rows
}

export async function listProposalsByProposer(db, contributorId, { limit = 50 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT} where p.proposer_id = $1::uuid order by p.created_at desc, p.id desc limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

// Open proposals the contributor may review: not their own proposals.
export async function listOpenProposalsForReview(db, contributorId, { limit = 50 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT}
      where p.status = 'open' and p.proposer_id is distinct from $1::uuid
      order by p.created_at asc, p.id asc limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

export async function updateProposalStatus(db, id, { status, reviewHash = null }) {
  const result = await db.query(
    `update content.edit_proposals
        set status = $2, review_hash = $3, updated_at = now()
      where id = $1::uuid
        and status in ('open', 'approved', 'rejected')
      returning id, status, review_hash as "reviewHash"`,
    [id, status, reviewHash],
  )
  return result.rows[0] || null
}

// Marks open/approved proposals whose base revision is no longer current as
// stale. Returns the number of rows updated.
export async function markStaleProposals(db, articleId) {
  const result = await db.query(
    `update content.edit_proposals p
        set status = 'stale', updated_at = now()
       from content.articles a
      where p.article_id = a.id
        and p.article_id = $1::uuid
        and p.status in ('open', 'approved')
        and p.base_revision_id is distinct from a.current_revision_id`,
    [articleId],
  )
  return result.rowCount || 0
}

export async function upsertProposalReview(db, { proposalId, reviewerId, verdict, body, accuracyOk, sourcesOk, qualityOk }) {
  const result = await db.query(
    `insert into content.proposal_reviews
       (proposal_id, reviewer_id, verdict, body, accuracy_ok, sources_ok, quality_ok)
     values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7)
     on conflict (proposal_id, reviewer_id) do update
       set verdict = excluded.verdict,
           body = excluded.body,
           accuracy_ok = excluded.accuracy_ok,
           sources_ok = excluded.sources_ok,
           quality_ok = excluded.quality_ok,
           updated_at = now()
     returning id`,
    [proposalId, reviewerId, verdict, body || '', accuracyOk ?? null, sourcesOk ?? null, qualityOk ?? null],
  )
  return result.rows[0].id
}

export async function getProposalReview(db, proposalId, reviewerId) {
  const result = await db.query(
    `select id from content.proposal_reviews
      where proposal_id = $1::uuid and reviewer_id = $2::uuid limit 1`,
    [proposalId, reviewerId],
  )
  return result.rows[0] || null
}

export async function insertProposalContributor(db, { proposalId, contributorId, role = 'collaborator' }) {
  await db.query(
    `insert into content.proposal_contributors (proposal_id, contributor_id, role)
     values ($1::uuid, $2::uuid, $3)
     on conflict (proposal_id, contributor_id) do nothing`,
    [proposalId, contributorId, role],
  )
}

// Wallet addresses of everyone credited on a proposal, sorted for the review
// commitment. Used when computing the on-chain review hash.
export async function listProposalContributorAddresses(db, proposalId) {
  const result = await db.query(
    `select distinct lower(c.owner_address) as address
       from content.proposal_contributors pc
       join content.contributors c on c.id = pc.contributor_id
      where pc.proposal_id = $1::uuid and c.owner_address is not null
      order by 1`,
    [proposalId],
  )
  return result.rows.map((row) => row.address)
}

// Contributor ids credited on a proposal (proposer + collaborators).
export async function listProposalContributorIds(db, proposalId) {
  const result = await db.query(
    `select contributor_id as "contributorId", role
       from content.proposal_contributors
      where proposal_id = $1::uuid
      order by created_at asc`,
    [proposalId],
  )
  return result.rows
}

export async function listProposalReviews(db, proposalIds) {
  if (!proposalIds.length) return []
  const result = await db.query(
    `${REVIEW_SELECT} where r.proposal_id = any($1::uuid[]) order by r.created_at asc, r.id asc`,
    [proposalIds],
  )
  return result.rows
}
