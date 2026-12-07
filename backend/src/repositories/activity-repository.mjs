import { badRequest } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'

const EVENT_TYPES = ['article-created', 'article-updated', 'revision-published']

const ACTIVITY_SELECT = `
  select
    e.id,
    e.type,
    e.actor_id as "actorId",
    e.article_id as "articleId",
    e.revision_id as "revisionId",
    e.summary,
    e.transaction_hash as "transactionHash",
    coalesce(rv.verification_status, e.verification_status) as "verificationStatus",
    e.created_at as "createdAt",
    e.created_at::text as "createdCursor",
    a.slug as "articleSlug",
    c.username as "actorUsername",
    c.name as "actor"
  from content.activity_events e
  join content.articles a on a.id = e.article_id
  join content.contributors c on c.id = e.actor_id
  left join content.article_revisions rv on rv.id = e.revision_id
`

export async function listActivity(db, { type, actorId, actorUsername, articleSlug, cursor: rawCursor, limit = 20 }) {
  if (type && !EVENT_TYPES.includes(type)) throw badRequest('type must be one of: article-created, article-updated, revision-published.')
  const cursor = decodeCursor(rawCursor, 'activity')
  const params = []
  const clauses = []
  const add = (value) => { params.push(value); return `$${params.length}` }

  if (type) clauses.push(`e.type = ${add(type)}`)
  if (actorId) clauses.push(`e.actor_id = ${add(actorId)}::uuid`)
  else if (actorUsername) clauses.push(`lower(c.username) = lower(${add(actorUsername)})`)
  if (articleSlug) clauses.push(`lower(a.slug) = lower(${add(articleSlug)})`)
  if (cursor) {
    params.push(cursor.v, cursor.id)
    clauses.push(`(e.created_at < $${params.length - 1}::timestamptz or (e.created_at = $${params.length - 1}::timestamptz and e.id < $${params.length}::uuid))`)
  }
  const where = clauses.length ? ` where ${clauses.join(' and ')}` : ''
  params.push(limit + 1)

  const result = await db.query(
    `${ACTIVITY_SELECT}${where}
     order by e.created_at desc, e.id desc
     limit $${params.length}`,
    params,
  )
  const rows = result.rows.slice(0, limit)
  const last = rows[rows.length - 1]
  const nextCursor = result.rows.length > limit && last
    ? encodeCursor({ k: 'activity', v: last.createdCursor, id: last.id })
    : null
  return { rows, nextCursor }
}

export async function insertActivityEvent(dbOrClient, { type, actorId, articleId, revisionId = null, summary, transactionHash = null, verificationStatus = 'unverified' }) {
  const result = await dbOrClient.query(
    `insert into content.activity_events (type, actor_id, article_id, revision_id, summary, transaction_hash, verification_status)
     values ($1, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7)
     returning id`,
    [type, actorId, articleId, revisionId, summary, transactionHash, verificationStatus],
  )
  return result.rows[0].id
}
