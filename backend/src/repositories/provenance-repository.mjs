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

// --- Attribution certificate reads -----------------------------------------

const CERTIFICATE_REVISION_SELECT = `
  select
    rv.id,
    rv.article_id as "articleId",
    a.slug as "articleSlug",
    rv.revision_number as "revisionNumber",
    rv.title,
    rv.summary,
    t.name as "topic",
    rv.tags,
    rv.content,
    rv.reference_urls as "referenceUrls",
    rv.content_hash as "contentHash",
    rv.previous_content_hash as "previousContentHash",
    rv.transaction_hash as "transactionHash",
    rv.verification_status as "verificationStatus",
    rv.created_at as "createdAt",
    c.username as "authorUsername",
    c.name as "authorName",
    c.wallet_address as "authorWalletAddress"
  from content.article_revisions rv
  join content.articles a on a.id = rv.article_id
  left join content.topics t on t.id = rv.topic_id
  left join content.contributors c on c.id = rv.author_id
`

export async function getCertificateRevision(db, revisionId) {
  const result = await db.query(
    `${CERTIFICATE_REVISION_SELECT} where rv.id = $1::uuid limit 1`,
    [revisionId],
  )
  return result.rows[0] || null
}

export async function getProvenanceRevisionBySlugAndId(db, slug, revisionId) {
  const result = await db.query(
    `${CERTIFICATE_REVISION_SELECT} where a.slug = $1 and rv.id = $2::uuid limit 1`,
    [slug, revisionId],
  )
  return result.rows[0] || null
}

// All contributors credited on a revision: proposal co-authors, the merger and
// the original revision author. Roles mirror content.revision_contributors.
export async function listRevisionContributorCredits(db, revisionId) {
  const result = await db.query(
    `select c.username, c.name, rc.role
       from content.revision_contributors rc
       join content.contributors c on c.id = rc.contributor_id
      where rc.revision_id = $1::uuid
      order by rc.role, c.username`,
    [revisionId],
  )
  return result.rows
}

// Reviewers who evaluated the proposal that produced this revision. This is
// Decipedia-issued off-chain editorial evidence anchored by the on-chain
// reviewHash — Gno does not record individual reviewer identities.
export async function listProposalReviewersForRevision(db, revisionId) {
  const result = await db.query(
    `select distinct c.username, c.name
       from content.revision_attributions ra
       join content.proposal_reviews pr on pr.proposal_id = ra.proposal_id
       join content.contributors c on c.id = pr.reviewer_id
      where ra.revision_id = $1::uuid
      order by c.username`,
    [revisionId],
  )
  return result.rows
}

export async function getAttributionCertificate(db, certificateId) {
  const result = await db.query(
    `select certificate_id as "certificateId", revision_id as "revisionId",
            article_id as "articleId", payload, signature, key_id as "keyId",
            created_at as "createdAt"
       from content.attribution_certificates
      where certificate_id = $1 limit 1`,
    [certificateId],
  )
  return result.rows[0] || null
}

export async function findAttributionCertificateByRevision(db, revisionId) {
  const result = await db.query(
    `select certificate_id as "certificateId", revision_id as "revisionId",
            article_id as "articleId", payload, signature, key_id as "keyId",
            created_at as "createdAt"
       from content.attribution_certificates
      where revision_id = $1::uuid
      order by created_at desc limit 1`,
    [revisionId],
  )
  return result.rows[0] || null
}

export async function insertAttributionCertificate(db, { certificateId, revisionId, articleId, payload, signature, keyId }) {
  const result = await db.query(
    `insert into content.attribution_certificates
       (certificate_id, revision_id, article_id, payload, signature, key_id)
     values ($1, $2::uuid, $3::uuid, $4::jsonb, $5, $6)
     on conflict (certificate_id) do nothing
     returning certificate_id as "certificateId"`,
    [certificateId, revisionId, articleId, JSON.stringify(payload), signature, keyId],
  )
  return result.rows[0] || null
}

export async function getRevisionAttribution(db, revisionId) {
  const result = await db.query(
    `select ra.proposal_id as "proposalId", ra.review_hash as "reviewHash",
            ra.created_at as "createdAt",
            pc.username as "proposerUsername", pc.name as "proposerName",
            mc.username as "mergerUsername", mc.name as "mergerName"
       from content.revision_attributions ra
       left join content.contributors pc on pc.id = ra.proposer_id
       left join content.contributors mc on mc.id = ra.merged_by_id
      where ra.revision_id = $1::uuid limit 1`,
    [revisionId],
  )
  return result.rows[0] || null
}
