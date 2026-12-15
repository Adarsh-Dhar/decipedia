// Translation proposals: drafts, review and approval lifecycle for
// translated articles, bound to the exact source revision translated.

const PROPOSAL_SELECT = `
  select p.id, p.source_article_id as "sourceArticleId",
         sa.slug as "sourceSlug", sa.title as "sourceTitle",
         p.source_revision_id as "sourceRevisionId",
         sr.revision_number as "sourceRevisionNumber",
         p.target_article_id as "targetArticleId",
         ta.slug as "targetSlug", ta.title as "targetTitle",
         p.target_language as "targetLanguage",
         p.translated_content_hash as "translatedContentHash",
         p.proposed_by_id as "proposedById",
         pb.username as "proposedByUsername", pb.name as "proposedByName",
         p.status, p.reviewed_by_id as "reviewedById",
         rb.username as "reviewedByUsername", rb.name as "reviewedByName",
         p.decision_reason as "decisionReason",
         p.created_at as "createdAt", p.updated_at as "updatedAt",
         p.reviewed_at as "reviewedAt",
         sa.current_revision_id as "sourceCurrentRevisionId",
         sr.topic_id as "sourceTopicId",
         cur.author_id as "sourceAuthorId"
    from content.translation_proposals p
    join content.articles sa on sa.id = p.source_article_id
    left join content.article_revisions sr on sr.id = p.source_revision_id
    left join content.article_revisions cur on cur.id = sa.current_revision_id
    left join content.articles ta on ta.id = p.target_article_id
    left join content.contributors pb on pb.id = p.proposed_by_id
    left join content.contributors rb on rb.id = p.reviewed_by_id
`

export async function insertTranslationProposal(db, proposal) {
  const result = await db.query(
    `insert into content.translation_proposals
       (source_article_id, source_revision_id, target_article_id, target_language,
        translated_content_hash, proposed_by_id, status)
     values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::uuid, $7)
     returning id`,
    [proposal.sourceArticleId, proposal.sourceRevisionId || null,
     proposal.targetArticleId || null, proposal.targetLanguage,
     proposal.translatedContentHash || null, proposal.proposedById || null,
     proposal.status || 'draft'],
  )
  return result.rows[0]?.id || null
}

export async function getTranslationProposal(db, id) {
  const result = await db.query(`${PROPOSAL_SELECT} where p.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function getTranslationProposalForUpdate(db, id) {
  const result = await db.query(`${PROPOSAL_SELECT} where p.id = $1::uuid for update of p`, [id])
  return result.rows[0] || null
}

export async function listTranslationProposalsForSource(db, sourceArticleId, { limit = 100 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT} where p.source_article_id = $1::uuid
     order by p.created_at desc limit $2`,
    [sourceArticleId, limit],
  )
  return result.rows
}

export async function listTranslationProposalsForTarget(db, targetArticleId, { limit = 100 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT} where p.target_article_id = $1::uuid
     order by p.created_at desc limit $2`,
    [targetArticleId, limit],
  )
  return result.rows
}

export async function listTranslationProposalsByProposer(db, contributorId, { limit = 100 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT} where p.proposed_by_id = $1::uuid
     order by p.created_at desc limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

export async function listPendingTranslationProposalsForReviewer(db, contributorId, { limit = 100 } = {}) {
  const result = await db.query(
    `${PROPOSAL_SELECT}
      where p.status = 'pending_review' and p.proposed_by_id <> $1::uuid
      order by p.created_at asc limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

export async function updateTranslationProposal(db, id, { status, reviewedById = null, decisionReason = null, translatedContentHash }) {
  const result = await db.query(
    `update content.translation_proposals
        set status = $2,
            reviewed_by_id = coalesce($3::uuid, reviewed_by_id),
            decision_reason = $4,
            translated_content_hash = coalesce($5, translated_content_hash),
            reviewed_at = case when $2 in ('approved', 'rejected') then now() else reviewed_at end,
            updated_at = now()
      where id = $1::uuid
      returning id`,
    [id, status, reviewedById, decisionReason, translatedContentHash || null],
  )
  return result.rows[0] || null
}

// Flag proposals whose recorded source revision no longer matches the
// source article's current revision.
export async function markOutdatedTranslationProposals(db, sourceArticleId) {
  const result = await db.query(
    `update content.translation_proposals p
        set status = 'outdated', updated_at = now()
       from content.articles a
      where p.source_article_id = a.id
        and p.source_article_id = $1::uuid
        and p.status in ('approved', 'pending_review')
        and p.source_revision_id is not null
        and a.current_revision_id is not null
        and p.source_revision_id <> a.current_revision_id
      returning p.id`,
    [sourceArticleId],
  )
  return result.rows.length
}
