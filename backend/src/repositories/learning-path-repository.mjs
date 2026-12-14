// Learning paths: ordered sequences of articles. Paths are created and
// managed by their author (a contributor); readers track per-article
// completion in content.account_path_progress keyed by wallet owner address.

import { badRequest, notFound } from '../http.mjs'

const PATH_SELECT = `
  select
    p.id,
    p.slug,
    p.title,
    p.description,
    p.author_id as "authorId",
    p.status,
    p.published_at as "publishedAt",
    p.created_at as "createdAt",
    p.updated_at as "updatedAt",
    c.username as "authorUsername",
    c.name as "authorName",
    (select count(*)::int from content.learning_path_items i where i.path_id = p.id) as "itemCount"
  from content.learning_paths p
  left join content.contributors c on c.id = p.author_id
`

const ITEM_SELECT = `
  select
    i.path_id as "pathId",
    i.position,
    i.article_id as "articleId",
    i.note,
    a.slug as "articleSlug",
    r.title,
    r.summary,
    r.tags,
    a.status as "articleStatus"
  from content.learning_path_items i
  join content.articles a on a.id = i.article_id
  join content.article_revisions r on r.id = a.current_revision_id
`

export async function insertLearningPath(db, path) {
  const result = await db.query(
    `insert into content.learning_paths (slug, title, description, author_id, status)
     values ($1, $2, $3, $4::uuid, $5)
     returning id`,
    [path.slug, path.title, path.description || '', path.authorId, path.status || 'draft'],
  )
  return result.rows[0]
}

export async function getLearningPathBySlug(db, slug) {
  const result = await db.query(`${PATH_SELECT} where p.slug = $1 limit 1`, [slug])
  return result.rows[0] || null
}

export async function getLearningPathById(db, id) {
  const result = await db.query(`${PATH_SELECT} where p.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function listLearningPaths(db, { status = 'published', cursor, limit = 20 } = {}) {
  const clauses = []
  const params = []
  if (status) {
    params.push(status)
    clauses.push(`p.status = $${params.length}`)
  }
  if (cursor) {
    params.push(cursor.publishedAt || cursor.createdAt, cursor.id)
    clauses.push(`(coalesce(p.published_at, p.created_at), p.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
  }
  params.push(limit + 1)
  const result = await db.query(
    `${PATH_SELECT}
     ${clauses.length ? `where ${clauses.join(' and ')}` : ''}
     order by coalesce(p.published_at, p.created_at) desc, p.id desc
     limit $${params.length}`,
    params,
  )
  return result.rows
}

export async function listLearningPathsByAuthor(db, authorId) {
  const result = await db.query(
    `${PATH_SELECT} where p.author_id = $1::uuid order by p.updated_at desc`,
    [authorId],
  )
  return result.rows
}

export async function updateLearningPath(db, id, { title, description, status }) {
  const result = await db.query(
    `update content.learning_paths
        set title = coalesce($2, title),
            description = coalesce($3, description),
            status = coalesce($4, status),
            published_at = case when $4 = 'published' and published_at is null then now()
                                when $4 = 'draft' then null
                                else published_at end,
            updated_at = now()
      where id = $1::uuid
      returning id`,
    [id, title ?? null, description ?? null, status ?? null],
  )
  return result.rows[0] || null
}

export async function listPathItems(db, pathId) {
  const result = await db.query(
    `${ITEM_SELECT} where i.path_id = $1::uuid order by i.position asc`,
    [pathId],
  )
  return result.rows
}

export async function getPathItem(db, pathId, articleId) {
  const result = await db.query(
    `${ITEM_SELECT} where i.path_id = $1::uuid and i.article_id = $2::uuid limit 1`,
    [pathId, articleId],
  )
  return result.rows[0] || null
}

export async function insertPathItem(db, { pathId, articleId, position, note }) {
  const result = await db.query(
    `insert into content.learning_path_items (path_id, position, article_id, note)
     values ($1::uuid, $2, $3::uuid, $4)
     on conflict (path_id, article_id) do update set note = excluded.note
     returning position`,
    [pathId, position, articleId, note || ''],
  )
  return result.rows[0] || null
}

export async function nextPathItemPosition(db, pathId) {
  const result = await db.query(
    `select coalesce(max(position), 0) + 1 as next from content.learning_path_items where path_id = $1::uuid`,
    [pathId],
  )
  return result.rows[0]?.next ?? 1
}

export async function deletePathItem(db, pathId, articleId) {
  const result = await db.query(
    `delete from content.learning_path_items
      where path_id = $1::uuid and article_id = $2::uuid
      returning article_id as "articleId"`,
    [pathId, articleId],
  )
  return result.rows[0] || null
}

// Rewrites positions to match the given article order (1-based). Must run
// inside a transaction: positions are first shifted above the current maximum
// so no intermediate state collides with the (path_id, position) primary key,
// then the requested positions are assigned.
export async function reorderPathItems(db, pathId, articleIds) {
  if (new Set(articleIds).size !== articleIds.length) {
    throw badRequest('articleIds must not contain duplicates.')
  }
  const max = await db.query(
    `select coalesce(max(position), 0) as max from content.learning_path_items where path_id = $1::uuid`,
    [pathId],
  )
  const offset = max.rows[0]?.max ?? 0
  await db.query(
    `update content.learning_path_items set position = position + $2
      where path_id = $1::uuid`,
    [pathId, offset],
  )
  for (const [index, articleId] of articleIds.entries()) {
    const updated = await db.query(
      `update content.learning_path_items set position = $3
        where path_id = $1::uuid and article_id = $2::uuid`,
      [pathId, articleId, index + 1],
    )
    if (updated.rowCount === 0) {
      throw notFound('Every articleId must belong to this learning path.')
    }
  }
}

export async function upsertPathProgress(db, { ownerAddress, pathId, articleId }) {
  const result = await db.query(
    `insert into content.account_path_progress (owner_address, path_id, article_id, completed_at)
     values ($1, $2::uuid, $3::uuid, now())
     on conflict (owner_address, path_id, article_id)
     do update set completed_at = now()
     returning article_id as "articleId", completed_at as "completedAt"`,
    [ownerAddress, pathId, articleId],
  )
  return result.rows[0] || null
}

export async function deletePathProgress(db, ownerAddress, pathId, articleId) {
  const result = await db.query(
    `delete from content.account_path_progress
      where owner_address = $1 and path_id = $2::uuid and article_id = $3::uuid
      returning article_id as "articleId"`,
    [ownerAddress, pathId, articleId],
  )
  return result.rows[0] || null
}

export async function listPathProgress(db, ownerAddress, pathId) {
  const result = await db.query(
    `select article_id as "articleId", completed_at as "completedAt"
       from content.account_path_progress
      where owner_address = $1 and path_id = $2::uuid`,
    [ownerAddress, pathId],
  )
  return result.rows
}
