import { articleLexicalScores, searchContent } from '../repositories/search-repository.mjs'
import { listEmbeddingModels, semanticSearchArticles } from '../repositories/embedding-repository.mjs'
import { listArticlesByIds } from '../repositories/article-repository.mjs'
import { toArticleSummary } from '../mappers.mjs'
import { badRequest, serviceUnavailable } from '../http.mjs'

// Hybrid ranking: semantic similarity carries most of the weight, lexical
// relevance keeps exact-term matches competitive, and freshness breaks ties
// toward recently updated articles. These are tuning values, not measured
// optima.
const SEMANTIC_WEIGHT = 0.65
const LEXICAL_WEIGHT = 0.25
const FRESHNESS_WEIGHT = 0.10
const FRESHNESS_HALF_LIFE_DAYS = 180

function clamp01(value) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return 0
  return Math.min(1, Math.max(0, numeric))
}

function freshnessScore(updatedAt) {
  const time = updatedAt ? Date.parse(updatedAt) : NaN
  if (!Number.isFinite(time)) return 0.5
  const ageDays = Math.max(0, (Date.now() - time) / 86_400_000)
  return 1 / (1 + ageDays / FRESHNESS_HALF_LIFE_DAYS)
}

export function createSearchService(db, { embedder } = {}) {
  return {
    async query(params) {
      return searchContent(db, params)
    },

    // Hybrid semantic search: vector similarity blended with lexical rank and
    // freshness. Requires the embedding provider; degrades to a useful empty
    // response when the configured model has no indexed embeddings yet.
    async semanticQuery({ q, limit = 20 }) {
      const query = String(q || '').trim()
      if (query.length < 2 || query.length > 200) {
        throw badRequest('q must contain between 2 and 200 characters.')
      }
      if (!embedder?.enabled) {
        throw serviceUnavailable('Semantic search is not configured on this deployment.')
      }
      const embedding = await embedder.embed(query)
      if (!embedding) {
        throw serviceUnavailable('Semantic search is not configured on this deployment.')
      }

      const models = await listEmbeddingModels(db)
      if (!models.includes(embedder.config.model)) {
        return {
          query,
          mode: 'semantic',
          model: embedder.config.model,
          items: [],
          nextCursor: null,
          message: models.length
            ? `No embeddings indexed for model "${embedder.config.model}" yet. Indexed models: ${models.join(', ')}.`
            : 'No article embeddings are indexed yet. The embedding worker has not populated semantic search.',
        }
      }

      const candidateLimit = Math.min(Math.max(limit * 3, 30), 100)
      const [semanticHits, lexicalRows] = await Promise.all([
        semanticSearchArticles(db, { embedding, model: embedder.config.model, limit: candidateLimit }),
        articleLexicalScores(db, { q: query, limit: 50 }).catch(() => []),
      ])

      const lexicalById = new Map()
      let maxRank = 0
      for (const row of lexicalRows) {
        const rank = Number(row.rank) || 0
        lexicalById.set(row.articleId, rank)
        if (rank > maxRank) maxRank = rank
      }

      const candidates = new Map()
      for (const hit of semanticHits) {
        candidates.set(hit.article.id, { article: hit.article, similarity: hit.similarity })
      }

      // Lexical-only candidates still need article summaries for display.
      const missingIds = [...lexicalById.keys()].filter((id) => !candidates.has(id))
      if (missingIds.length) {
        const rows = await listArticlesByIds(db, missingIds)
        for (const row of rows) {
          candidates.set(row.id, { article: toArticleSummary(row), similarity: null })
        }
      }

      const scored = [...candidates.entries()].map(([articleId, entry]) => {
        const hasSemantic = entry.similarity !== null && entry.similarity !== undefined
        const semantic = hasSemantic ? clamp01(entry.similarity) : 0
        const lexical = maxRank > 0 ? clamp01((lexicalById.get(articleId) || 0) / maxRank) : 0
        const freshness = freshnessScore(entry.article.updatedAt)
        const score = SEMANTIC_WEIGHT * semantic + LEXICAL_WEIGHT * lexical + FRESHNESS_WEIGHT * freshness
        return {
          articleId,
          article: entry.article,
          score,
          similarity: hasSemantic ? Math.round(clamp01(entry.similarity) * 1000) / 1000 : undefined,
        }
      })

      scored.sort((a, b) => b.score - a.score || a.articleId.localeCompare(b.articleId))
      const items = scored.slice(0, limit).map((entry) => ({
        type: 'article',
        article: entry.article,
        score: Math.round(entry.score * 1000) / 1000,
        ...(entry.similarity !== undefined ? { similarity: entry.similarity } : {}),
      }))

      return {
        query,
        mode: 'semantic',
        model: embedder.config.model,
        weights: { semantic: SEMANTIC_WEIGHT, lexical: LEXICAL_WEIGHT, freshness: FRESHNESS_WEIGHT },
        items,
        nextCursor: null,
      }
    },
  }
}
