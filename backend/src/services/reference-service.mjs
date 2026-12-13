import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { listChecksForArticle } from '../repositories/reference-repository.mjs'
import { notFound } from '../http.mjs'
import { iso } from '../http.mjs'

// Public "source health" view: the current revision's reference URLs joined
// with the latest check result. A reachable URL only means the link responded
// — it says nothing about accuracy or authority.
export function createReferenceService(db) {
  return {
    async listForArticle(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      // Only checks recorded against the article's CURRENT revision are
      // relevant; checks from superseded revisions must not leak into the
      // public source-health view.
      const checks = await listChecksForArticle(db, article.id, { revisionId: article.revisionId })
      const byUrl = new Map(checks.map((row) => [row.url, row]))
      const items = (article.referenceUrls || []).map((url) => {
        const check = byUrl.get(url)
        return {
          url,
          revisionId: article.revisionId,
          revisionNumber: article.revisionNumber ?? null,
          status: check?.status || 'pending',
          httpStatus: check?.httpStatus ?? null,
          finalUrl: check?.finalUrl ?? null,
          checkedAt: check?.checkedAt ? iso(check.checkedAt) : null,
          errorCode: check?.errorCode ?? null,
        }
      })
      return { articleSlug: article.slug, items }
    },
  }
}
