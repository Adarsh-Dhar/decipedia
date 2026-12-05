import { badRequest } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'

const TOPIC_SELECT = `
  select
    t.id,
    t.slug,
    t.name,
    t.description,
    t.icon,
    t.created_at as "createdAt",
    (select count(*)::int
       from content.article_revisions r
       join content.articles a on a.id = r.article_id and a.status = 'published' and a.current_revision_id = r.id
      where r.topic_id = t.id) as "articleCount"
  from content.topics t
`

export async function listTopics(db, { q, cursor: rawCursor, limit = 20 }) {
  const cursor = decodeCursor(rawCursor, 'topics')
  const params = []
  const clauses = []
  if (q) {
    params.push(`%${q}%`)
    clauses.push(`(t.name ilike $${params.length} or t.description ilike $${params.length} or t.slug ilike $${params.length})`)
  }
  if (cursor) {
    params.push(cursor.name, cursor.id)
    clauses.push(`(lower(t.name) > lower($${params.length - 1}) or (lower(t.name) = lower($${params.length - 1}) and t.id > $${params.length}::uuid))`)
  }
  const where = clauses.length ? ` where ${clauses.join(' and ')}` : ''
  params.push(limit + 1)

  const result = await db.query(
    `${TOPIC_SELECT}${where}
     order by lower(t.name) asc, t.id asc
     limit $${params.length}`,
    params,
  )
  const rows = result.rows.slice(0, limit)
  const last = rows[rows.length - 1]
  const nextCursor = result.rows.length > limit && last
    ? encodeCursor({ k: 'topics', name: String(last.name), id: last.id })
    : null
  return { rows, nextCursor }
}

export async function listTopicsByIds(db, ids) {
  if (!ids.length) return []
  const result = await db.query(`${TOPIC_SELECT} where t.id = any($1::uuid[])`, [ids])
  const byId = new Map(result.rows.map((row) => [row.id, row]))
  return ids.map((id) => byId.get(id)).filter(Boolean)
}

export async function getTopicBySlug(db, slug) {
  const result = await db.query(`${TOPIC_SELECT} where lower(t.slug) = lower($1) limit 1`, [slug])
  return result.rows[0] || null
}

export async function findTopicBySlugOrName(db, slugOrName) {
  const result = await db.query(
    `${TOPIC_SELECT} where lower(t.slug) = lower($1) or lower(t.name) = lower($1) limit 1`,
    [slugOrName],
  )
  return result.rows[0] || null
}

export async function createTopic(db, { slug, name, description = '' }) {
  const inserted = await db.query(
    `insert into content.topics (slug, name, description) values ($1, $2, $3)
     on conflict (slug) do nothing
     returning id, slug, name, description, icon, created_at as "createdAt"`,
    [slug, name, description],
  )
  if (inserted.rows[0]) return inserted.rows[0]
  const existing = await db.query(`${TOPIC_SELECT} where lower(t.slug) = lower($1) limit 1`, [slug])
  return existing.rows[0] || null
}

// Related topics rule: other topics whose published articles share at least
// one tag with this topic's published articles, ranked by shared-article count.
export async function listRelatedTopics(db, topicId, limit = 4) {
  const result = await db.query(
    `${TOPIC_SELECT}
     where t.id in (
       select r2.topic_id
       from content.article_revisions r2
       join content.articles a2 on a2.id = r2.article_id and a2.status = 'published' and a2.current_revision_id = r2.id
       where r2.topic_id <> $1::uuid
         and exists (
           select 1
           from unnest(r2.tags) tg
           join lateral (
             select unnest(r3.tags) as tag
             from content.article_revisions r3
             join content.articles a3 on a3.id = r3.article_id and a3.status = 'published' and a3.current_revision_id = r3.id
             where r3.topic_id = $1::uuid
           ) own on own.tag = tg
         )
       group by r2.topic_id
       order by count(distinct r2.article_id) desc, r2.topic_id
       limit $2
     )
     order by lower(t.name) asc`,
    [topicId, limit],
  )
  return result.rows
}

export { badRequest }
