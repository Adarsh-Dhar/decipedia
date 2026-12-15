// Permanent archive records: one row per archived revision snapshot.
// Records move pending -> processing -> archived|failed; failed records are
// retried with exponential backoff and claims expire so crashed workers do
// not wedge a revision forever.

const CLAIM_TTL = `interval '15 minutes'`

// Atomically claim an archive job for a revision. Returns the record row
// when the caller owns the job, or null when the revision is already
// archived, in-flight under a live claim, or not yet due for retry.
export async function claimArchiveJob(db, { revisionId, archiveUri, contentHash, claimOwner }) {
  const result = await db.query(
    `insert into content.archive_records
       (revision_id, archive_uri, content_hash, status, replicas, claimed_at, claim_owner, last_attempt_at)
     values ($1::uuid, $2, $3, 'processing', '[]'::jsonb, now(), $4, now())
     on conflict (revision_id) do update set
       status = 'processing',
       claimed_at = now(),
       claim_owner = $4,
       last_attempt_at = now(),
       next_retry_at = null
     where content.archive_records.status in ('pending', 'failed')
        and (content.archive_records.next_retry_at is null
             or content.archive_records.next_retry_at <= now())
        or (content.archive_records.status = 'processing'
            and content.archive_records.claimed_at < now() - ${CLAIM_TTL})
     returning id, revision_id as "revisionId"`,
    [revisionId, archiveUri, contentHash, claimOwner],
  )
  return result.rows[0] || null
}

export async function completeArchiveJob(db, id, { archiveUri, contentHash, bytes, replicas }) {
  const result = await db.query(
    `update content.archive_records
        set status = 'archived', archive_uri = $2, content_hash = $3, bytes = $4,
            replicas = $5::jsonb, archived_at = now(),
            claimed_at = null, claim_owner = null, next_retry_at = null
      where id = $1::uuid
      returning id`,
    [id, archiveUri, contentHash, bytes ?? null, JSON.stringify(replicas || [])],
  )
  return result.rows[0] || null
}

export async function failArchiveJob(db, id, { replicas = [], error = null } = {}) {
  const merged = [...(replicas || [])]
  if (error) merged.push({ error: String(error) })
  const result = await db.query(
    `update content.archive_records
        set status = 'failed',
            retry_count = retry_count + 1,
            last_attempt_at = now(),
            next_retry_at = now() + (least(power(2, retry_count), 64) * interval '5 minutes'),
            replicas = $2::jsonb,
            claimed_at = null, claim_owner = null
      where id = $1::uuid
      returning id, retry_count as "retryCount", next_retry_at as "nextRetryAt"`,
    [id, JSON.stringify(merged)],
  )
  return result.rows[0] || null
}

export async function getArchiveRecordForRevision(db, revisionId) {
  const result = await db.query(
    `select id, revision_id as "revisionId", archive_uri as "archiveUri",
            content_hash as "contentHash", bytes, status, replicas,
            retry_count as "retryCount", last_attempt_at as "lastAttemptAt",
            next_retry_at as "nextRetryAt",
            archived_at as "archivedAt", last_verified_at as "lastVerifiedAt",
            created_at as "createdAt"
       from content.archive_records where revision_id = $1::uuid limit 1`,
    [revisionId],
  )
  return result.rows[0] || null
}

export async function getArchiveRecordByHash(db, contentHash, { limit = 5 } = {}) {
  const result = await db.query(
    `select ar.id, ar.revision_id as "revisionId", r.revision_number as "revisionNumber",
            a.slug as "articleSlug",
            ar.archive_uri as "archiveUri", ar.content_hash as "contentHash",
            ar.bytes, ar.status, ar.replicas,
            ar.archived_at as "archivedAt", ar.last_verified_at as "lastVerifiedAt"
       from content.archive_records ar
       join content.article_revisions r on r.id = ar.revision_id
       join content.articles a on a.id = r.article_id
      where ar.content_hash = $1
      order by ar.status = 'archived' desc, ar.archived_at desc
      limit $2`,
    [contentHash, limit],
  )
  return result.rows
}

export async function markArchiveVerified(db, id) {
  await db.query(
    `update content.archive_records set last_verified_at = now() where id = $1::uuid`,
    [id],
  )
}

// Merge fresh replica health observations into the stored replicas array.
export async function updateArchiveReplicas(db, id, replicas) {
  await db.query(
    `update content.archive_records set replicas = $2::jsonb where id = $1::uuid`,
    [id, JSON.stringify(replicas || [])],
  )
}

export async function listArchiveRecordsForArticle(db, articleId, { limit = 100 } = {}) {
  const result = await db.query(
    `select ar.id, ar.revision_id as "revisionId", r.revision_number as "revisionNumber",
            ar.archive_uri as "archiveUri", ar.content_hash as "contentHash",
            ar.bytes, ar.status, ar.replicas, ar.retry_count as "retryCount",
            ar.next_retry_at as "nextRetryAt",
            ar.archived_at as "archivedAt", ar.last_verified_at as "lastVerifiedAt"
       from content.archive_records ar
       join content.article_revisions r on r.id = ar.revision_id
      where r.article_id = $1::uuid
      order by r.revision_number desc
      limit $2`,
    [articleId, limit],
  )
  return result.rows
}

// Revisions that need archive work: no record yet, a pending/failed record
// whose retry time has arrived, or a stale processing claim.
export async function listArchiveWork(db, { limit = 100 } = {}) {
  const result = await db.query(
    `select r.id as "revisionId", r.article_id as "articleId", a.slug as "articleSlug",
            r.content_hash as "contentHash", r.title, r.summary, r.content,
            r.reference_urls as "referenceUrls", r.tags, r.revision_number as "revisionNumber",
            r.created_at as "createdAt"
       from content.article_revisions r
       join content.articles a on a.id = r.article_id
       left join content.archive_records ar on ar.revision_id = r.id
      where r.content_hash is not null
        and (
          ar.id is null
          or ar.status = 'pending'
          or (ar.status = 'failed' and (ar.next_retry_at is null or ar.next_retry_at <= now()))
          or (ar.status = 'processing' and ar.claimed_at < now() - ${CLAIM_TTL})
        )
      order by r.created_at asc
      limit $1`,
    [limit],
  )
  return result.rows
}

export async function getArchiveStats(db) {
  const result = await db.query(
    `select count(*)::int as total,
            count(*) filter (where status = 'archived')::int as archived,
            count(*) filter (where status = 'failed')::int as failed,
            count(*) filter (where status = 'processing')::int as processing,
            coalesce(sum(bytes), 0)::bigint as bytes,
            max(archived_at) as "lastArchivedAt"
       from content.archive_records`,
  )
  return result.rows[0] || { total: 0, archived: 0, failed: 0, processing: 0, bytes: 0, lastArchivedAt: null }
}
