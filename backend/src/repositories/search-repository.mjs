import { badRequest } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'
import { listArticlesByIds } from './article-repository.mjs'
import { listTopicsByIds } from './topic-repository.mjs'
import { listContributorsByIds } from './contributor-repository.mjs'
import { toArticleSummary, toContributor, toTopic } from '../mappers.mjs'

const TYPES = ['article', 'topic', 'contributor']
const TYPE_ORDER = { article: 0, topic: 1, contributor: 2 }

// Global ordering for mixed results: relevance desc, then resource type,
// then resource id — fully deterministic for keyset pagination.
export async function searchContent(db, { q, type = 'all', cursor: rawCursor, limit = 20 }) {
  const trimmed = String(q || '').trim()
  if (trimmed.length < 2 || trimmed.length > 200) throw badRequest('q must contain between 2 and 200 characters.')
  const wanted = type === 'all' ? TYPES : TYPES.includes(type) ? [type] : null
  if (!wanted) throw badRequest('type must be one of: all, articles, topics, contributors.')

  const cursor = decodeCursor(rawCursor, 'search')
  const params = [trimmed]
  const clauses = [
    `sd.search_vector @@ websearch_to_tsquery('english', $1)`,
    `sd.resource_type = any($2::text[])`,
  ]
  params.push(wanted.map((t) => (t === 'articles' ? 'article' : t === 'topics' ? 'topic' : 'contributor')))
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
  const lastDoc = result.rows[limit]
  const nextCursor = lastDoc
    ? encodeCursor({ k: 'search', rank: lastDoc ? docs[docs.length - 1].rankText : null, type: docs[docs.length - 1]?.resourceType, id: docs[docs.length - 1]?.resourceId })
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
