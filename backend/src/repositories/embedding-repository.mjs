import { toArticleSummary } from '../mappers.mjs'
import { listArticlesByIds } from './article-repository.mjs'

function vectorLiteral(embedding) {
  return `[${embedding.map((value) => Number(value)).join(',')}]`
}

// Current revisions that have no embedding yet or whose content changed since
// the stored embedding was produced.
export async function listRevisionsNeedingEmbedding(db, { limit = 50, model = null } = {}) {
  const params = [limit]
  // Re-embed when the revision has no embedding, the content changed, or the
  // embedding was produced by a different model.
  const staleClause = model
    ? 'e.revision_id is null or e.content_hash is distinct from r.content_hash or e.model is distinct from $2'
    : 'e.revision_id is null or e.content_hash is distinct from r.content_hash'
  if (model) params.push(model)
  const result = await db.query(
    `select r.id as "revisionId", r.article_id as "articleId", a.slug,
            r.title, r.summary, r.content, r.tags, r.reference_urls as "referenceUrls",
            r.content_hash as "contentHash"
       from content.articles a
       join content.article_revisions r on r.id = a.current_revision_id
       left join content.article_embeddings e on e.revision_id = r.id
      where a.status = 'published'
        and (${staleClause})
      order by r.created_at asc
      limit $1`,
    params,
  )
  return result.rows
}

export async function upsertEmbedding(db, { revisionId, articleId, model, contentHash, embedding }) {
  await db.query(
    `insert into content.article_embeddings (revision_id, article_id, model, content_hash, embedding)
     values ($1::uuid, $2::uuid, $3, $4, $5::vector)
     on conflict (revision_id) do update
       set model = excluded.model,
           content_hash = excluded.content_hash,
           embedding = excluded.embedding,
           created_at = now()`,
    [revisionId, articleId, model, contentHash, vectorLiteral(embedding)],
  )
}

// Cosine-similarity search over current-revision embeddings. Only published
// articles whose current revision carries an embedding for `model` are
// eligible. Returns article summaries ordered by similarity desc.
export async function semanticSearchArticles(db, { embedding, model, limit = 20, minSimilarity = 0 }) {
  const result = await db.query(
    `select a.id, 1 - (e.embedding <=> $1::vector) as similarity
       from content.article_embeddings e
       join content.articles a on a.id = e.article_id and a.current_revision_id = e.revision_id
      where e.model = $2
        and a.status = 'published'
        and (1 - (e.embedding <=> $1::vector)) >= $4
      order by e.embedding <=> $1::vector asc, a.id asc
      limit $3`,
    [vectorLiteral(embedding), model, limit, minSimilarity],
  )
  const ids = result.rows.map((row) => row.id)
  const similarityById = new Map(result.rows.map((row) => [row.id, row.similarity]))
  const articles = await listArticlesByIds(db, ids)
  const byId = new Map(articles.map((row) => [row.id, toArticleSummary(row)]))
  const items = []
  for (const id of ids) {
    const article = byId.get(id)
    if (article) items.push({ article, similarity: similarityById.get(id) })
  }
  return items
}
