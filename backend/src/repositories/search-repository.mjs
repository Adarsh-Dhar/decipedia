import { badRequest } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'
import { listArticlesByIds } from './article-repository.mjs'
import { listTopicsByIds } from './topic-repository.mjs'
import { listContributorsByIds } from './contributor-repository.mjs'
import { toArticleSummary, toContributor, toTopic } from '../mappers.mjs'

// Upserts the search document for a content resource. Accepts a pg client or
// pool so callers can keep the index write inside the same transaction as the
// content write that produced it.
export async function upsertSearchDocument(dbOrClient, { resourceType, resourceId, title, body }) {
  await dbOrClient.query(
    `insert into content.search_documents (resource_type, resource_id, title, body)
     values ($1, $2::uuid, $3, $4)
     on conflict (resource_type, resource_id) do update set title = excluded.title, body = excluded.body, updated_at = now()`,
    [resourceType, resourceId, title, body],
  )
}

// Lexical relevance scores for published articles only, used by the hybrid
// semantic search ranking. Returns [{ articleId, rank }] ordered by rank desc.
export async function articleLexicalScores(db, { q, limit = 50 }) {
  const result = await db.query(
    `select sd.resource_id as "articleId",
            ts_rank_cd(sd.search_vector, websearch_to_tsquery('english', $1)) as rank
       from content.search_documents sd
       join content.articles a on a.id = sd.resource_id and a.status = 'published'
      where sd.resource_type = 'article'
        and sd.search_vector @@ websearch_to_tsquery('english', $1)
      order by rank desc, sd.resource_id asc
      limit $2`,
    [String(q || '').trim(), limit],
  )
  return result.rows
}

const TYPES = ['article', 'topic', 'contributor']
const TYPE_ALIASES = { all: null, articles: 'article', topics: 'topic', contributors: 'contributor', article: 'article', topic: 'topic', contributor: 'contributor' }

// Global ordering for mixed results: relevance desc, then resource type,
// then resource id — fully deterministic for keyset pagination.
export async function searchContent(db, { q, type = 'all', cursor: rawCursor, limit = 20 }) {
  const trimmed = String(q || '').trim()
  if (trimmed.length < 2 || trimmed.length > 200) throw badRequest('q must contain between 2 and 200 characters.')
  const normalizedType = TYPE_ALIASES[type]
  const wanted = type === 'all' ? TYPES : normalizedType ? [normalizedType] : null
  if (!wanted) throw badRequest('type must be one of: all, articles, topics, contributors.')

  const cursor = decodeCursor(rawCursor, 'search')
  const params = [trimmed]
  const clauses = [
    `sd.search_vector @@ websearch_to_tsquery('english', $1)`,
    `sd.resource_type = any($2::text[])`,
  ]
  params.push(wanted)
  if (cursor) {
    params.push(cursor.rank, cursor.type, cursor.id)
    clauses.push(`(
      ts_rank_cd(sd.search_vector, websearch_to_tsquery('english', $1)) < $${params.length - 2}::float8
      or (ts_rank_cd(sd.search_vector, websearch_to_tsquery('english', $1)) = $${params.length - 2}::float8
          and (case sd.resource_type when 'article' then 0 when 'topic' then 1 else 2 end) > $${params.length - 1}::int)
      or (ts_rank_cd(sd.search_vector, websearch_to_tsquery('english', $1)) = $${params.length - 2}::float8
          and (case sd.resource_type when 'article' then 0 when 'topic' then 1 else 2 end) = $${params.length - 1}::int
          and sd.resource_id > $${params.length}::uuid)
    )`)
  }
  params.push(limit + 1)

  const result = await db.query(
    `select sd.resource_type as "resourceType", sd.resource_id as "resourceId",
            ts_rank_cd(sd.search_vector, websearch_to_tsquery('english', $1)) as rank,
            ts_rank_cd(sd.search_vector, websearch_to_tsquery('english', $1))::text as "rankText"
       from content.search_documents sd
      where ${clauses.join(' and ')}
      order by rank desc,
               case sd.resource_type when 'article' then 0 when 'topic' then 1 else 2 end asc,
               sd.resource_id asc
      limit $${params.length}`,
    params,
  )

  const docs = result.rows.slice(0, limit)
  const nextCursor = result.rows.length > limit && docs.length
    ? encodeCursor({ k: 'search', rank: docs[docs.length - 1].rankText, type: docs[docs.length - 1].resourceType, id: docs[docs.length - 1].resourceId })
    : null

  const idsByType = { article: [], topic: [], contributor: [] }
  for (const doc of docs) idsByType[doc.resourceType]?.push(doc.resourceId)

  const [articles, topics, contributors] = await Promise.all([
    listArticlesByIds(db, idsByType.article),
    listTopicsByIds(db, idsByType.topic),
    listContributorsByIds(db, idsByType.contributor),
  ])
  const articleById = new Map(articles.map((row) => [row.id, toArticleSummary(row)]))
  const topicById = new Map(topics.map((row) => [row.id, toTopic(row)]))
  const contributorById = new Map(contributors.map((row) => [row.id, toContributor(row)]))

  const items = []
  for (const doc of docs) {
    if (doc.resourceType === 'article') {
      const article = articleById.get(doc.resourceId)
      if (article) items.push({ type: 'article', article })
    } else if (doc.resourceType === 'topic') {
      const topic = topicById.get(doc.resourceId)
      if (topic) items.push({ type: 'topic', topic })
    } else {
      const contributor = contributorById.get(doc.resourceId)
      if (contributor) items.push({ type: 'contributor', contributor })
    }
  }

  return { query: trimmed, items, nextCursor }
}
