import { listArticles, getArticleBySlug } from '../repositories/article-repository.mjs'
import { toArticleDetail, toArticleSummary } from '../mappers.mjs'

export function createArticleService(db) {
  return {
    async list(query) {
      const { rows, nextCursor, total } = await listArticles(db, query)
      return { items: rows.map(toArticleSummary), nextCursor, total }
    },

    async getBySlug(slug) {
      const row = await getArticleBySlug(db, slug)
      return row ? toArticleDetail(row) : null
    },
  }
}
