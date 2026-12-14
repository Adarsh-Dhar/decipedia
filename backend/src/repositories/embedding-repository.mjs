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

// Distinct models that currently have at least one stored embedding. The
// search service compares this against the configured model so a provider
// swap does not silently return empty semantic results.
export async function listEmbeddingModels(db) {
  const result = await db.query(
    `select distinct model from content.article_embeddings order by model`,
  )
  return result.rows.map((row) => row.model)
}

// Failure ledger for the embedding worker: one row per (revision, model)
// recording how many attempts failed and the most recent error.
export async function recordEmbeddingFailure(db, { revisionId, articleId, model, error }) {
  const message = String(error?.message || error || 'unknown error').slice(0, 500)
  await db.query(
    `insert into content.embedding_failures (revision_id, article_id, model, attempts, last_error, last_attempt_at)
     values ($1::uuid, $2::uuid, $3, 1, $4, now())
     on conflict (revision_id, model) do update
       set article_id = excluded.article_id,
           attempts = content.embedding_failures.attempts + 1,
           last_error = excluded.last_error,
           last_attempt_at = now()`,
    [revisionId, articleId, model, message],
  )
}

export async function clearEmbeddingFailure(db, { revisionId, model }) {
  await db.query(
    `delete from content.embedding_failures where revision_id = $1::uuid and model = $2`,
    [revisionId, model],
  )
}

// Cosine-similarity search over current-revision embeddings. Only published
// articles whose current revision carries an embedding for `model` are
// eligible. Returns article summaries ordered by similarity desc.
// Nearest neighbors of a specific revision's embedding (used for duplicate
// detection). Excludes nothing — callers filter out the source article.
export async function nearestArticlesToRevision(db, { revisionId, model, limit = 10, minSimilarity = 0 }) {
  const result = await db.query(
    `select a.id, 1 - (e.embedding <=> src.embedding) as similarity
       from content.article_embeddings src
       join content.article_embeddings e
         on e.model = src.model and e.article_id <> src.article_id
       join content.articles a on a.id = e.article_id and a.current_revision_id = e.revision_id
      where src.revision_id = $1::uuid and src.model = $2
        and a.status = 'published'
        and (1 - (e.embedding <=> src.embedding)) >= $4
      order by e.embedding <=> src.embedding asc, a.id asc
      limit $3`,
    [revisionId, model, limit, minSimilarity],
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
