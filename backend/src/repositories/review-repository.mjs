const REQUEST_COLUMNS = `
  rr.id,
  rr.article_id as "articleId",
  rr.revision_id as "revisionId",
  rr.requester_contributor_id as "requesterContributorId",
  rr.status,
  rr.created_at as "createdAt",
  rr.updated_at as "updatedAt",
  a.slug as "articleSlug",
  rv.revision_number as "revisionNumber",
  rv.content_hash as "contentHash",
  rv.author_id as "revisionAuthorId",
  rc.username as "requesterUsername",
  rc.name as "requesterName"
`

const REQUEST_FROM = `
  from content.article_review_requests rr
  join content.articles a on a.id = rr.article_id
  join content.article_revisions rv on rv.id = rr.revision_id
  left join content.contributors rc on rc.id = rr.requester_contributor_id
`

export async function createReviewRequest(db, { articleId, revisionId, requesterContributorId }) {
  const result = await db.query(
    `insert into content.article_review_requests (article_id, revision_id, requester_contributor_id)
     values ($1::uuid, $2::uuid, $3::uuid)
     returning id`,
    [articleId, revisionId, requesterContributorId],
  )
  return result.rows[0].id
}

export async function getReviewRequest(db, id) {
  const result = await db.query(
    `select rr.id, rr.article_id as "articleId", rr.revision_id as "revisionId",
            rr.requester_contributor_id as "requesterContributorId", rr.status,
            rv.author_id as "revisionAuthorId", rv.revision_number as "revisionNumber",
            a.slug as "articleSlug"
       from content.article_review_requests rr
       join content.article_revisions rv on rv.id = rr.revision_id
       join content.articles a on a.id = rr.article_id
      where rr.id = $1::uuid limit 1`,
    [id],
  )
  return result.rows[0] || null
}

export async function getOpenRequestForRevision(db, revisionId) {
  const result = await db.query(
    `select id, status from content.article_review_requests
      where revision_id = $1::uuid and status = 'open' limit 1`,
    [revisionId],
  )
  return result.rows[0] || null
}

export async function listReviewRequestsForArticle(db, articleId) {
  const result = await db.query(
    `select ${REQUEST_COLUMNS} ${REQUEST_FROM}
      where rr.article_id = $1::uuid order by rr.created_at desc`,
    [articleId],
  )
  return result.rows
}

// Open requests a contributor could act on: not their own requests and not
// revisions they authored.
export async function listOpenReviewRequests(db, { contributorId, limit = 50 }) {
  const result = await db.query(
    `select ${REQUEST_COLUMNS} ${REQUEST_FROM}
      where rr.status = 'open'
        and rr.requester_contributor_id is distinct from $1::uuid
        and rv.author_id is distinct from $1::uuid
      order by rr.created_at desc limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

export async function setReviewRequestStatus(db, id, status) {
  const result = await db.query(
    `update content.article_review_requests set status = $2, updated_at = now()
      where id = $1::uuid returning id, status`,
    [id, status],
  )
  return result.rows[0] || null
}

const REVIEW_SELECT = `
  select
    rv.id,
    rv.request_id as "requestId",
    rv.reviewer_contributor_id as "reviewerContributorId",
    rv.verdict,
    rv.summary,
    rv.created_at as "createdAt",
    c.username as "reviewerUsername",
    c.name as "reviewerName"
  from content.article_reviews rv
  left join content.contributors c on c.id = rv.reviewer_contributor_id
`

export async function listReviewsForRequests(db, requestIds) {
  if (!requestIds.length) return []
  const result = await db.query(
    `${REVIEW_SELECT} where rv.request_id = any($1::uuid[]) order by rv.created_at desc`,
    [requestIds],
  )
  return result.rows
}

export async function getContributorOwnerAddress(db, contributorId) {
  const result = await db.query(
    `select owner_address as "ownerAddress", username, name
       from content.contributors where id = $1::uuid limit 1`,
    [contributorId],
  )
  return result.rows[0] || null
}

export async function getContributorReview(db, requestId, reviewerContributorId) {
  const result = await db.query(
    `select id from content.article_reviews
      where request_id = $1::uuid and reviewer_contributor_id = $2::uuid limit 1`,
    [requestId, reviewerContributorId],
  )
  return result.rows[0] || null
}

export async function countRecentReviewsByContributor(db, contributorId, { hours = 24 } = {}) {
  const result = await db.query(
    `select count(*)::int as count from content.article_reviews
      where reviewer_contributor_id = $1::uuid
        and created_at > now() - ($2 || ' hours')::interval`,
    [contributorId, String(hours)],
  )
  return result.rows[0]?.count || 0
}

// Review history per reviewer across the whole platform — used by the
// transparency index to weigh reviewer reliability by qualification status,
// review volume and recorded outcomes rather than raw counts alone.
export async function reviewStatsForContributors(db, contributorIds) {
  if (!contributorIds.length) return []
  const result = await db.query(
    `select reviewer_contributor_id as "contributorId",
            count(*)::int as "totalReviews",
            count(*) filter (where verdict = 'approved')::int as approved,
            count(*) filter (where verdict = 'changes_requested')::int as "changesRequested",
            count(*) filter (where verdict = 'rejected')::int as rejected,
            min(created_at) as "firstReviewAt",
            max(created_at) as "lastReviewAt"
       from content.article_reviews
      where reviewer_contributor_id = any($1::uuid[])
      group by reviewer_contributor_id`,
    [contributorIds],
  )
  return result.rows
}

export async function insertReview(db, { requestId, reviewerContributorId, verdict, summary }) {
  const result = await db.query(
    `insert into content.article_reviews (request_id, reviewer_contributor_id, verdict, summary)
     values ($1::uuid, $2::uuid, $3, $4)
     returning id`,
    [requestId, reviewerContributorId, verdict, summary],
  )
  return result.rows[0].id
}
