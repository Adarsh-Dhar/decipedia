// Reference (source) health checks. Rows are mutable diagnostics keyed by
// (revision_id, url); they never touch the immutable revision snapshot.
// Every upsert also appends a row to content.reference_check_events so the
// full check history survives re-checks.

const CHECK_COLUMNS = `
  rc.id, rc.revision_id as "revisionId", rc.url, rc.status,
  rc.http_status as "httpStatus", rc.final_url as "finalUrl",
  rc.checked_at as "checkedAt", rc.error_code as "errorCode",
  rc.identifier_type as "identifierType", rc.identifier,
  rc.title, rc.publisher, rc.published_date as "publishedDate",
  rc.details,
  rv.revision_number as "revisionNumber"
`

export async function listChecksForArticle(db, articleId, { revisionId = null } = {}) {
  const params = [articleId]
  const revisionClause = revisionId ? ' and rc.revision_id = $2::uuid' : ''
  if (revisionId) params.push(revisionId)
  const result = await db.query(
    `select ${CHECK_COLUMNS}
       from content.reference_checks rc
       join content.article_revisions rv on rv.id = rc.revision_id
      where rv.article_id = $1::uuid${revisionClause}
      order by rc.url`,
    params,
  )
  return result.rows
}

// Append-only check history for one article (optionally one revision).
export async function listCheckEventsForArticle(db, articleId, { revisionId = null, limit = 200 } = {}) {
  const params = [articleId, limit]
  const revisionClause = revisionId ? ' and e.revision_id = $3::uuid' : ''
  if (revisionId) params.push(revisionId)
  const result = await db.query(
    `select e.id, e.revision_id as "revisionId", e.url, e.status,
            e.http_status as "httpStatus", e.final_url as "finalUrl",
            e.error_code as "errorCode", e.details, e.checked_at as "checkedAt",
            rv.revision_number as "revisionNumber"
       from content.reference_check_events e
       join content.article_revisions rv on rv.id = e.revision_id
      where rv.article_id = $1::uuid${revisionClause}
      order by e.checked_at desc
      limit $2`,
    params,
  )
  return result.rows
}

// Upserts the latest check result and appends the matching history event in
// one statement. `details` carries etag/last-modified (for content-drift
// detection) and soft-404/paywall sniff flags; a contentChanged flag is
// merged in when the validator headers differ from the previous check.
export async function upsertReferenceCheck(dbOrClient, {
  revisionId, url, status, httpStatus = null, finalUrl = null, errorCode = null,
  identifierType = null, identifier = null, title = null, publisher = null,
  publishedDate = null, details = {},
}) {
  const detailsJson = JSON.stringify(details || {})
  const result = await dbOrClient.query(
    `with upserted as (
       insert into content.reference_checks
         (revision_id, url, status, http_status, final_url, checked_at, error_code,
          identifier_type, identifier, title, publisher, published_date, details, updated_at)
       values ($1::uuid, $2, $3, $4, $5, now(), $6, $7, $8, $9, $10, $11, $12::jsonb, now())
       on conflict (revision_id, url) do update set
         status = excluded.status,
         http_status = excluded.http_status,
         final_url = excluded.final_url,
         checked_at = excluded.checked_at,
         error_code = excluded.error_code,
         identifier_type = coalesce(excluded.identifier_type, content.reference_checks.identifier_type),
         identifier = coalesce(excluded.identifier, content.reference_checks.identifier),
         title = coalesce(excluded.title, content.reference_checks.title),
         publisher = coalesce(excluded.publisher, content.reference_checks.publisher),
         published_date = coalesce(excluded.published_date, content.reference_checks.published_date),
         details = (
           select coalesce(content.reference_checks.details, '{}'::jsonb)
                  || excluded.details
                  || jsonb_build_object('contentChanged',
                       case
                         when content.reference_checks.details->>'etag' is not null
                          and excluded.details->>'etag' is not null
                          and content.reference_checks.details->>'etag' <> excluded.details->>'etag' then true
                         when content.reference_checks.details->>'lastModified' is not null
                          and excluded.details->>'lastModified' is not null
                          and content.reference_checks.details->>'lastModified' <> excluded.details->>'lastModified' then true
                         else coalesce((content.reference_checks.details->>'contentChanged')::boolean, false)
                       end)
         ),
         updated_at = now()
       returning id, revision_id, url, status, http_status, final_url, error_code, details, checked_at
     ),
     logged as (
       insert into content.reference_check_events
         (check_id, revision_id, url, status, http_status, final_url, error_code, details, checked_at)
       select id, revision_id, url, status, http_status, final_url, error_code, details, checked_at
         from upserted
       returning check_id
     )
     select id from upserted`,
    [revisionId, url, status, httpStatus, finalUrl, errorCode,
      identifierType, identifier, title, publisher, publishedDate, detailsJson],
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

// Resolves a revision selector (uuid or revision number) for an article.
export async function getRevisionIdForArticle(db, articleId, { revisionId = null, revisionNumber = null } = {}) {
  if (revisionId) {
    const result = await db.query(
      `select id from content.article_revisions where article_id = $1::uuid and id = $2::uuid limit 1`,
      [articleId, revisionId],
    )
    return result.rows[0]?.id || null
  }
  if (revisionNumber !== null && revisionNumber !== undefined) {
    const result = await db.query(
      `select id from content.article_revisions where article_id = $1::uuid and revision_number = $2::int limit 1`,
      [articleId, revisionNumber],
    )
    return result.rows[0]?.id || null
  }
  return null
}
