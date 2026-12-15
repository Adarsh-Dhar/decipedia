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

// Append-only lifecycle events. Inserted in the same transaction as the
// proposal update they describe; the table trigger rejects mutation.
export async function insertTranslationProposalEvent(db, event) {
  const result = await db.query(
    `insert into content.translation_proposal_events
       (proposal_id, from_status, to_status, actor_id, action, reason,
        source_revision_id, target_article_id, translated_content_hash)
     values ($1::uuid, $2, $3, $4::uuid, $5, $6, $7::uuid, $8::uuid, $9)
     returning id`,
    [event.proposalId, event.fromStatus || null, event.toStatus, event.actorId || null,
     event.action, event.reason || null, event.sourceRevisionId || null,
     event.targetArticleId || null, event.translatedContentHash || null],
  )
  return result.rows[0]?.id || null
}

const EVENT_SELECT = `
  select e.id, e.proposal_id as "proposalId",
         e.from_status as "fromStatus", e.to_status as "toStatus",
         e.action, e.reason,
         e.source_revision_id as "sourceRevisionId",
         e.target_article_id as "targetArticleId",
         e.translated_content_hash as "translatedContentHash",
         e.created_at as "createdAt",
         c.username as "actorUsername", c.name as "actorName"
    from content.translation_proposal_events e
    left join content.contributors c on c.id = e.actor_id
`

export async function listTranslationProposalEvents(db, proposalIds) {
  if (!proposalIds.length) return []
  const result = await db.query(
    `${EVENT_SELECT} where e.proposal_id = any($1::uuid[])
     order by e.created_at asc, e.id asc`,
    [proposalIds],
  )
  return result.rows
}

// Flag proposals whose recorded source revision no longer matches the
// source article's current revision. Each transition is recorded as an
// 'outdated' audit event inside the same transaction as the status update.
export async function markOutdatedTranslationProposals(db, sourceArticleId) {
  const run = async (q) => {
    const candidates = await q.query(
      `select p.id, p.status as "fromStatus", p.source_revision_id as "sourceRevisionId",
              p.target_article_id as "targetArticleId",
              p.translated_content_hash as "translatedContentHash"
         from content.translation_proposals p
         join content.articles a on a.id = p.source_article_id
        where p.source_article_id = $1::uuid
          and p.status in ('approved', 'pending_review')
          and p.source_revision_id is not null
          and a.current_revision_id is not null
          and p.source_revision_id <> a.current_revision_id
        for update of p`,
      [sourceArticleId],
    )
    for (const row of candidates.rows) {
      await q.query(
        `update content.translation_proposals
            set status = 'outdated', updated_at = now()
          where id = $1::uuid and status = $2`,
        [row.id, row.fromStatus],
      )
      await insertTranslationProposalEvent(q, {
        proposalId: row.id,
        fromStatus: row.fromStatus,
        toStatus: 'outdated',
        action: 'outdated',
        sourceRevisionId: row.sourceRevisionId,
        targetArticleId: row.targetArticleId,
        translatedContentHash: row.translatedContentHash,
      })
    }
    return candidates.rows.length
  }
  if (typeof db.withTransaction === 'function') return db.withTransaction(run)
  return run(db)
}
