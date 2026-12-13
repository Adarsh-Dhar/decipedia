// Reference (source) health checks. Rows are mutable diagnostics keyed by
// (revision_id, url); they never touch the immutable revision snapshot.

export async function listChecksForArticle(db, articleId, { revisionId = null } = {}) {
  const params = [articleId]
  const revisionClause = revisionId ? ' and rc.revision_id = $2::uuid' : ''
  if (revisionId) params.push(revisionId)
  const result = await db.query(
    `select rc.id, rc.revision_id as "revisionId", rc.url, rc.status,
            rc.http_status as "httpStatus", rc.final_url as "finalUrl",
            rc.checked_at as "checkedAt", rc.error_code as "errorCode",
            rv.revision_number as "revisionNumber"
       from content.reference_checks rc
       join content.article_revisions rv on rv.id = rc.revision_id
      where rv.article_id = $1::uuid${revisionClause}
      order by rc.url`,
    params,
  )
  return result.rows
}

export async function upsertReferenceCheck(dbOrClient, { revisionId, url, status, httpStatus = null, finalUrl = null, errorCode = null }) {
  const result = await dbOrClient.query(
    `insert into content.reference_checks
       (revision_id, url, status, http_status, final_url, checked_at, error_code, updated_at)
     values ($1::uuid, $2, $3, $4, $5, now(), $6, now())
     on conflict (revision_id, url) do update set
       status = excluded.status,
       http_status = excluded.http_status,
       final_url = excluded.final_url,
       checked_at = excluded.checked_at,
       error_code = excluded.error_code,
       updated_at = now()
     returning id`,
    [revisionId, url, status, httpStatus, finalUrl, errorCode],
  )
  return result.rows[0].id
}

// Revisions whose references have never been checked (or are stale pending).
export async function listUncheckedReferences(db, { limit = 200 } = {}) {
  const result = await db.query(
    `select rv.id as "revisionId", u.url
       from content.article_revisions rv
       cross join lateral unnest(rv.reference_urls) as u(url)
      where rv.verification_status = 'verified'
        and not exists (
          select 1 from content.reference_checks rc
           where rc.revision_id = rv.id and rc.url = u.url
        )
      order by rv.created_at desc
      limit $1`,
    [limit],
  )
  return result.rows
}

// Re-check candidates: previously checked URLs older than the recheck window.
export async function listStaleReferences(db, { olderThanHours = 168, limit = 200 } = {}) {
  const result = await db.query(
    `select rc.revision_id as "revisionId", rc.url
       from content.reference_checks rc
       join content.article_revisions rv on rv.id = rc.revision_id
      where rv.verification_status = 'verified'
        and rc.checked_at < now() - ($2 || ' hours')::interval
      order by rc.checked_at asc
      limit $1`,
    [limit, String(olderThanHours)],
  )
  return result.rows
}
