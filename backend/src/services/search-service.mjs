import { searchContent } from '../repositories/search-repository.mjs'
import { semanticSearchArticles } from '../repositories/embedding-repository.mjs'
import { serviceUnavailable } from '../http.mjs'

export function createSearchService(db, { embedder } = {}) {
  return {
    async query(params) {
      return searchContent(db, params)
    },

    // Vector search over current-revision embeddings. Requires the embedding
    // provider to be configured; reports unavailable otherwise.
    async semanticQuery({ q, limit = 20 }) {
      if (!embedder?.enabled) {
        throw serviceUnavailable('Semantic search is not configured on this deployment.')
      }
      const embedding = await embedder.embed(q)
      if (!embedding) {
        throw serviceUnavailable('Semantic search is not configured on this deployment.')
      }
      const hits = await semanticSearchArticles(db, {
        embedding,
        model: embedder.config.model,
        limit,
      })
      return {
        query: String(q || '').trim(),
        mode: 'semantic',
        model: embedder.config.model,
        items: hits.map((hit) => ({
          type: 'article',
          article: hit.article,
          similarity: Math.round(hit.similarity * 1000) / 1000,
        })),
        nextCursor: null,
      }
    },
  }
}
