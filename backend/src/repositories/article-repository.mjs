import { badRequest } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'
import { toArticleSummary } from '../mappers.mjs'

const ARTICLE_SELECT = `
  select
    a.id,
    a.slug,
    a.language,
    a.created_at as "createdAt",
    a.updated_at as "updatedAt",
    a.updated_at::text as "updatedCursor",
    a.status,
    r.id as "revisionId",
    r.title,
    r.summary,
    r.tags,
    r.content,
    r.reference_urls as "referenceUrls",
    r.content_hash as "contentHash",
    r.previous_content_hash as "previousContentHash",
    r.transaction_hash as "transactionHash",
    r.verification_status as "verificationStatus",
    r.revision_number as "revisionNumber",
    r.revision_summary as "revisionSummary",
    r.created_at as "revisionCreatedAt",
    r.author_id as "authorId",
    t.id as "topicId",
    t.name as "topic",
    t.slug as "topicSlug",
    c.id as "contributorId",
    c.username as "authorUsername",
    c.name as "author",
    (select count(*)::int from content.article_revisions ar where ar.article_id = a.id) as "revisions",
    greatest(1, ceil(coalesce(cardinality(regexp_split_to_array(btrim(r.content), '\\s+')), 0) / 220.0))::int as "readingTime"
  from content.articles a
  join content.article_revisions r on r.id = a.current_revision_id
  left join content.topics t on t.id = r.topic_id
  left join content.contributors c on c.id = r.author_id
  where a.status = 'published'
`

const SORTS = {
  updated: { direction: 'desc', key: 'updated' },
  reading: { direction: 'asc', key: 'reading' },
  revisions: { direction: 'desc', key: 'revisions' },
}

function buildFilters({ q, topic, tag, author, topicId, authorId, language }) {
  const clauses = []
  const params = []
  const add = (value) => { params.push(value); return `$${params.length}` }

  if (q) {
    clauses.push(`exists (
      select 1 from content.search_documents sd
      where sd.resource_type = 'article' and sd.resource_id = a.id
        and sd.search_vector @@ websearch_to_tsquery('english', ${add(q)})
    )`)
  }
  if (topicId) {
    clauses.push(`r.topic_id = ${add(topicId)}::uuid`)
  } else if (topic) {
    clauses.push(`(lower(t.slug) = lower(${add(topic)}) or lower(t.name) = lower(${add(topic)}))`)
  }
  if (tag) {
    clauses.push(`exists (select 1 from unnest(r.tags) tg where lower(tg) = lower(${add(tag)}))`)
  }
  if (authorId) {
    clauses.push(`r.author_id = ${add(authorId)}::uuid`)
  } else if (author) {
    clauses.push(`lower(c.username) = lower(${add(author)})`)
  }
  if (language) {
    clauses.push(`lower(a.language) = lower(${add(language)})`)
  }
  return { clauses, params }
}

function outerCursorClause(sort, cursor, params) {
  if (!cursor) return ''
  if (sort === 'updated') {
    params.push(cursor.v, cursor.id)
    return ` and (s."updatedAt" < $${params.length - 1}::timestamptz or (s."updatedAt" = $${params.length - 1}::timestamptz and s.id < $${params.length}::uuid))`
  }
  if (sort === 'reading') {
    params.push(cursor.v, cursor.id)
    return ` and (s."readingTime" > $${params.length - 1}::int or (s."readingTime" = $${params.length - 1}::int and s.id > $${params.length}::uuid))`
  }
  params.push(cursor.v, cursor.id)
  return ` and (s."revisions" < $${params.length - 1}::int or (s."revisions" = $${params.length - 1}::int and s.id < $${params.length}::uuid))`
}

function nextCursorFor(sort, rows, limit) {
  if (rows.length <= limit) return null
  const last = rows[limit - 1]
  const value = sort === 'updated' ? last.updatedCursor : sort === 'reading' ? last.readingTime : last.revisions
  return encodeCursor({ k: 'articles', sort, v: value, id: last.id })
}

export async function listArticles(db, { q, topic, tag, author, topicId, authorId, language, sort = 'updated', cursor: rawCursor, limit = 20 }) {
  const sortKey = SORTS[sort]
  if (!sortKey) throw badRequest('sort must be one of: updated, reading, revisions.')
  const cursor = decodeCursor(rawCursor, 'articles')
  if (cursor && cursor.sort !== sort) throw badRequest('The cursor does not match the requested sort order.')

  const { clauses, params } = buildFilters({ q, topic, tag, author, topicId, authorId, language })
  const where = clauses.length ? ` and ${clauses.join(' and ')}` : ''

  const countResult = await db.query(
    `select count(*)::int as total from content.articles a
     join content.article_revisions r on r.id = a.current_revision_id
     left join content.topics t on t.id = r.topic_id
     left join content.contributors c on c.id = r.author_id
     where a.status = 'published'${where}`,
    params,
  )
  const total = countResult.rows[0]?.total ?? 0

  const direction = sortKey.direction
  const outerParams = [...params]
  const cursorClause = outerCursorClause(sort, cursor, outerParams)
  const limitParam = outerParams.length + 1
  outerParams.push(limit + 1)

  const result = await db.query(
    `select * from (${ARTICLE_SELECT}${where}) s
     where true${cursorClause}
     order by s."${sort === 'updated' ? 'updatedAt' : sort === 'reading' ? 'readingTime' : 'revisions'}" ${direction}, s.id ${direction}
     limit $${limitParam}`,
    outerParams,
  )

  const rows = result.rows.slice(0, limit)
  return { rows, nextCursor: nextCursorFor(sort, result.rows, limit), total }
}

export async function getArticleBySlug(db, slug) {
  const result = await db.query(`${ARTICLE_SELECT} and a.slug = $1 limit 1`, [slug])
  return result.rows[0] || null
}

export async function listArticlesByIds(db, ids) {
  if (!ids.length) return []
  const result = await db.query(`${ARTICLE_SELECT} and a.id = any($1::uuid[])`, [ids])
  const byId = new Map(result.rows.map((row) => [row.id, row]))
  return ids.map((id) => byId.get(id)).filter(Boolean)
}

export async function getArticleRowById(db, id) {
  const result = await db.query(`${ARTICLE_SELECT} and a.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

// Resolve a topic slug-or-name filter to a topic id when possible so topic
// article listings share the exact same query path as /v1/articles.
export async function findTopicId(db, slugOrName) {
  const result = await db.query(
    `select id from content.topics where lower(slug) = lower($1) or lower(name) = lower($1) limit 1`,
    [slugOrName],
  )
  return result.rows[0]?.id || null
}

export async function topicExists(db, slug) {
  const result = await db.query(
    `select 1 from content.topics where lower(slug) = lower($1) limit 1`,
    [slug],
  )
  return result.rows.length > 0
}

export async function findContributorIdByUsername(db, username) {
  const result = await db.query(
    `select id, is_public, owner_address from content.contributors where lower(username) = lower($1) limit 1`,
    [username],
  )
  return result.rows[0] || null
}

// Fork relationships recorded by the indexer after on-chain verification.
// getForkOrigin describes where THIS article was forked from; listArticleForks
// lists the articles that were forked FROM this one.
export async function getForkOrigin(db, articleId) {
  const result = await db.query(
    `select f.source_article_id as "sourceArticleId",
            f.source_revision_id as "sourceRevisionId",
            sa.slug as "sourceSlug",
            sr.revision_number as "sourceRevisionNumber",
            sr.content_hash as "sourceContentHash",
            f.created_at as "forkedAt",
            fc.username as "forkedByUsername", fc.name as "forkedByName"
       from content.article_forks f
       join content.articles sa on sa.id = f.source_article_id
       join content.article_revisions sr on sr.id = f.source_revision_id
       left join content.contributors fc on fc.id = f.forked_by_id
      where f.fork_article_id = $1::uuid
      limit 1`,
    [articleId],
  )
  return result.rows[0] || null
}

export async function listArticleForks(db, articleId, { limit = 50 } = {}) {
  const result = await db.query(
    `select f.fork_article_id as "forkArticleId", f.created_at as "forkedAt",
            fc.username as "forkedByUsername", fc.name as "forkedByName"
       from content.article_forks f
       left join content.contributors fc on fc.id = f.forked_by_id
      where f.source_article_id = $1::uuid
      order by f.created_at desc, f.fork_article_id asc
      limit $2`,
    [articleId, limit],
  )
  if (!result.rows.length) return []
  const articles = await listArticlesByIds(db, result.rows.map((row) => row.forkArticleId))
  const byId = new Map(articles.map((row) => [row.id, row]))
  const items = []
  for (const row of result.rows) {
    const article = byId.get(row.forkArticleId)
    if (!article) continue
    items.push({
      article: toArticleSummary(article),
      forkedAt: row.forkedAt,
      forkedBy: row.forkedByUsername ? { username: row.forkedByUsername, name: row.forkedByName || row.forkedByUsername } : null,
    })
  }
  return items
}
