import { getArticleRowById } from '../repositories/article-repository.mjs'
import { getRevisionById, listRevisions } from '../repositories/revision-repository.mjs'
import { toRevisionDetail, toRevisionSummary } from '../mappers.mjs'
import { badRequest, notFound } from '../http.mjs'

export function createRevisionService(db) {
  async function requireArticle(articleIdOrSlug) {
    // Routes resolve the slug to an article id first; kept for safety.
    return articleIdOrSlug
  }

  return {
    async list(articleId, query) {
      const { rows, nextCursor } = await listRevisions(db, articleId, query)
      return { items: rows.map(toRevisionSummary), nextCursor }
    },

    async get(articleId, revisionId) {
      const row = await getRevisionById(db, articleId, revisionId)
      return row ? toRevisionDetail(row) : null
    },

    async compare(articleId, fromRevisionId, toRevisionId) {
      if (fromRevisionId === toRevisionId) throw badRequest('fromRevisionId and toRevisionId must be different.')
      const [before, after] = await Promise.all([
        getRevisionById(db, articleId, fromRevisionId),
        getRevisionById(db, articleId, toRevisionId),
      ])
      if (!before || !after) throw notFound('One or both revisions do not exist for this article.')
      return { before: toRevisionDetail(before), after: toRevisionDetail(after) }
    },
  }
}
