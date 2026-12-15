// AI proposals: reviewable records of model-assisted output. Generated
// content is never published directly — a human accepts or rejects each
// proposal through the existing editorial workflow.

export async function insertAiProposal(db, proposal) {
  const result = await db.query(
    `insert into content.ai_proposals
       (proposal_type, owner_address, draft_id, article_id, revision_id,
        requested_by_id, provider, model, input_hash, output, suggested_sources, status)
     values ($1, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, $9, $10::jsonb, $11::jsonb, $12)
     returning id`,
    [proposal.proposalType, proposal.ownerAddress,
     proposal.draftId || null, proposal.articleId || null, proposal.revisionId || null,
     proposal.requestedById || null, proposal.provider || null, proposal.model || null,
     proposal.inputHash || null, JSON.stringify(proposal.output || {}),
     JSON.stringify(proposal.suggestedSources || []), proposal.status || 'proposed'],
  )
  return result.rows[0]?.id || null
}

const PROPOSAL_SELECT = `
  select p.id, p.proposal_type as "proposalType", p.owner_address as "ownerAddress",
         p.draft_id as "draftId", p.article_id as "articleId",
         a.slug as "articleSlug", a.title as "articleTitle",
         p.revision_id as "revisionId",
         p.requested_by_id as "requestedById",
         c.username as "requestedByUsername", c.name as "requestedByName",
         p.provider, p.model, p.input_hash as "inputHash",
         p.output, p.suggested_sources as "suggestedSources",
         p.status, p.reviewed_by_id as "reviewedById",
         rb.username as "reviewedByUsername", rb.name as "reviewedByName",
         p.decision_reason as "decisionReason",
         p.created_at as "createdAt", p.reviewed_at as "reviewedAt"
    from content.ai_proposals p
    left join content.articles a on a.id = p.article_id
    left join content.contributors c on c.id = p.requested_by_id
    left join content.contributors rb on rb.id = p.reviewed_by_id
`

export async function getAiProposal(db, id) {
  const result = await db.query(`${PROPOSAL_SELECT} where p.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function getAiProposalForUpdate(db, id) {
  const result = await db.query(`${PROPOSAL_SELECT} where p.id = $1::uuid for update of p`, [id])
  return result.rows[0] || null
}

export async function listAiProposalsForOwner(db, ownerAddress, { limit = 100 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT} where p.owner_address = $1
     order by p.created_at desc limit $2`,
    [ownerAddress, limit],
  )
  return result.rows
}

export async function listAiProposalsForArticle(db, articleId, { ownerAddress = null, limit = 100 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT} where p.article_id = $1::uuid
       ${ownerAddress ? 'and p.owner_address = $3' : ''}
     order by p.created_at desc limit $2`,
    ownerAddress ? [articleId, limit, ownerAddress] : [articleId, limit],
  )
  return result.rows
}

export async function updateAiProposalStatus(db, id, { status, reviewedById = null, decisionReason = null }) {
  const result = await db.query(
    `update content.ai_proposals
        set status = $2,
            reviewed_by_id = coalesce($3::uuid, reviewed_by_id),
            decision_reason = $4,
            reviewed_at = case when $2 in ('accepted', 'rejected') then now() else reviewed_at end
      where id = $1::uuid
      returning id`,
    [id, status, reviewedById, decisionReason],
  )
  return result.rows[0] || null
}
