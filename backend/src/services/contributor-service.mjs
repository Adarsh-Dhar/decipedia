import {
  getContributorByAuthUserId,
  getContributorByUsername,
  getContributorByWallet,
  getContributorById,
  listContributors,
  listContributorsByIds,
} from '../repositories/contributor-repository.mjs'
import { listArticles } from '../repositories/article-repository.mjs'
import { listActivity } from '../repositories/activity-repository.mjs'
import { toActivityEvent, toArticleSummary, toContributor } from '../mappers.mjs'
import { notFound } from '../http.mjs'

const RECENT_ARTICLES_LIMIT = 6

export function createContributorService(db) {
  async function profileWithRecentArticles(row) {
    if (!row) return null
    const { rows } = await listArticles(db, { authorId: row.id, sort: 'updated', limit: RECENT_ARTICLES_LIMIT })
    return { contributor: toContributor(row), recentArticles: rows.map(toArticleSummary) }
  }

  return {
    async list(query) {
      const { rows, nextCursor } = await listContributors(db, query)
      return { items: rows.map(toContributor), nextCursor }
    },

    async getByUsername(username) {
      const row = await getContributorByUsername(db, username)
      // is_public is enforced inside the repository query.
      return profileWithRecentArticles(row && row.isPublic ? row : null)
    },

    async getByWallet(address) {
      const row = await getContributorByWallet(db, address)
      return profileWithRecentArticles(row)
    },

    async getById(id) {
      return getContributorById(db, id)
    },

    async getByAuthUserId(authUserId) {
      return getContributorByAuthUserId(db, authUserId)
    },

    async listArticles(username, query) {
      const contributor = await getContributorByUsername(db, username)
      if (!contributor || !contributor.isPublic) throw notFound('The requested contributor does not exist.')
      const { rows, nextCursor, total } = await listArticles(db, { ...query, authorId: contributor.id })
      return { items: rows.map(toArticleSummary), nextCursor, total }
    },

    async listActivity(username, query) {
      const contributor = await getContributorByUsername(db, username)
      if (!contributor || !contributor.isPublic) throw notFound('The requested contributor does not exist.')
      const { rows, nextCursor } = await listActivity(db, { ...query, actorId: contributor.id })
      return { items: rows.map(toActivityEvent), nextCursor }
    },
  }
}
