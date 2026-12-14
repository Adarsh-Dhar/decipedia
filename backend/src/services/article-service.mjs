import { getArticleBySlug, getForkOrigin, listArticleForks, listArticles } from '../repositories/article-repository.mjs'
import { toArticleDetail, toArticleSummary } from '../mappers.mjs'
import { iso } from '../http.mjs'

function toForkOrigin(row) {
  if (!row) return null
  return {
    sourceArticleId: row.sourceArticleId,
    sourceSlug: row.sourceSlug,
    sourceRevisionId: row.sourceRevisionId,
    sourceRevisionNumber: row.sourceRevisionNumber ?? null,
    sourceContentHash: row.sourceContentHash,
    forkedAt: iso(row.forkedAt),
    forkedBy: row.forkedByUsername ? { username: row.forkedByUsername, name: row.forkedByName || row.forkedByUsername } : null,
  }
}

export function createArticleService(db) {
  return {
    async list(query) {
      const { rows, nextCursor, total } = await listArticles(db, query)
      return { items: rows.map(toArticleSummary), nextCursor, total }
    },

    async getBySlug(slug) {
      const row = await getArticleBySlug(db, slug)
      if (!row) return null
      const detail = toArticleDetail(row)
      detail.fork = toForkOrigin(await getForkOrigin(db, row.id))
      return detail
    },

    // Articles that were forked FROM the given article (verified on-chain).
    async listForks(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) return null
      const items = await listArticleForks(db, article.id)
      return { items }
    },

    // Where the given article was forked from, or null when it is not a fork.
    async getForkSource(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) return null
      return { source: toForkOrigin(await getForkOrigin(db, article.id)) }
    },
  }
}
