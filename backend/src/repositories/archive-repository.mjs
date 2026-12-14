// Permanent archive records: one row per archived revision snapshot.

export async function insertArchiveRecord(db, record) {
  const result = await db.query(
    `insert into content.archive_records (revision_id, archive_uri, content_hash, bytes, status, replicas)
     values ($1::uuid, $2, $3, $4, $5, $6)
     on conflict (revision_id) do nothing
     returning id`,
    [record.revisionId, record.archiveUri, record.contentHash, record.bytes ?? null,
     record.status || 'archived', JSON.stringify(record.replicas || [])],
  )
  return result.rows[0] || null
}

export async function getArchiveRecordForRevision(db, revisionId) {
  const result = await db.query(
    `select id, revision_id as "revisionId", archive_uri as "archiveUri",
            content_hash as "contentHash", bytes, status, replicas,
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

export async function listArchiveRecordsForArticle(db, articleId, { limit = 100 } = {}) {
  const result = await db.query(
    `select ar.id, ar.revision_id as "revisionId", r.revision_number as "revisionNumber",
            ar.archive_uri as "archiveUri", ar.content_hash as "contentHash",
            ar.bytes, ar.status, ar.replicas, ar.archived_at as "archivedAt",
            ar.last_verified_at as "lastVerifiedAt"
       from content.archive_records ar
       join content.article_revisions r on r.id = ar.revision_id
      where r.article_id = $1::uuid
      order by r.revision_number desc
      limit $2`,
    [articleId, limit],
  )
  return result.rows
}

export async function listUnarchivedRevisions(db, { limit = 100 } = {}) {
  const result = await db.query(
    `select r.id as "revisionId", r.article_id as "articleId", a.slug as "articleSlug",
            r.content_hash as "contentHash", r.title, r.summary, r.content,
            r.reference_urls as "referenceUrls", r.tags, r.revision_number as "revisionNumber",
            r.created_at as "createdAt"
       from content.article_revisions r
       join content.articles a on a.id = r.article_id
       left join content.archive_records ar on ar.revision_id = r.id
      where ar.id is null and r.content_hash is not null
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
            coalesce(sum(bytes), 0)::bigint as bytes,
            max(archived_at) as "lastArchivedAt"
       from content.archive_records`,
  )
  return result.rows[0] || { total: 0, archived: 0, failed: 0, bytes: 0, lastArchivedAt: null }
}
