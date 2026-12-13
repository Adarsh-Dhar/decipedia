// Provenance reads: everything needed to audit an article's revision chain —
// authors (with wallet attribution), content hashes, publication intents and
// reviews, all pinned to immutable revision snapshots.

const REVISION_PROVENANCE_SELECT = `
  select
    rv.id,
    rv.revision_number as "revisionNumber",
    rv.author_id as "authorId",
    rv.title,
    rv.summary,
    rv.topic_id as "topicId",
    t.name as "topic",
    rv.tags,
    rv.content,
    rv.reference_urls as "referenceUrls",
    rv.revision_summary as "revisionSummary",
    rv.content_hash as "contentHash",
    rv.previous_content_hash as "previousContentHash",
    rv.transaction_hash as "transactionHash",
    rv.verification_status as "verificationStatus",
    rv.created_at as "createdAt",
    c.username as "authorUsername",
    c.name as "authorName",
    c.wallet_address as "authorWalletAddress",
    c.owner_address as "authorOwnerAddress"
  from content.article_revisions rv
  left join content.topics t on t.id = rv.topic_id
  left join content.contributors c on c.id = rv.author_id
`

export async function listProvenanceRevisions(db, articleId) {
  const result = await db.query(
    `${REVISION_PROVENANCE_SELECT}
      where rv.article_id = $1::uuid
      order by rv.revision_number asc`,
    [articleId],
  )
  return result.rows
}

export async function listPublicationIntentsForArticle(db, articleId) {
  const result = await db.query(
    `select p.id, p.kind, p.status, p.transaction_hash as "transactionHash",
            p.chain_id as "chainId", p.realm_path as "realmPath",
            p.failure_reason as "failureReason",
            p.revision_id as "revisionId", p.article_id as "articleId",
            p.expected_wallet_address as "expectedWalletAddress",
            p.created_at as "createdAt", p.updated_at as "updatedAt"
       from content.publication_intents p
      where p.article_id = $1::uuid or p.revision_id in (
        select id from content.article_revisions where article_id = $1::uuid
      )
      order by p.created_at asc`,
    [articleId],
  )
  return result.rows
}

export async function listReviewsForArticle(db, articleId) {
  const result = await db.query(
    `select rr.revision_id as "revisionId",
            rv.id as "reviewId", rv.verdict, rv.summary, rv.created_at as "createdAt",
            c.username as "reviewerUsername", c.name as "reviewerName"
       from content.article_review_requests rr
       join content.article_reviews rv on rv.request_id = rr.id
       left join content.contributors c on c.id = rv.reviewer_contributor_id
      where rr.article_id = $1::uuid
      order by rv.created_at asc`,
    [articleId],
  )
  return result.rows
}
