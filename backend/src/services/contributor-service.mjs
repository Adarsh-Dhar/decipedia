import { createHash } from 'node:crypto'
import {
  claimContributor,
  getContributorByAuthUserId,
  getContributorByUsername,
  getContributorByWallet,
  getContributorById,
  getContributorClaimTarget,
  listContributors,
  listContributorsByIds,
} from '../repositories/contributor-repository.mjs'
import { listArticles } from '../repositories/article-repository.mjs'
import { listActivity } from '../repositories/activity-repository.mjs'
import { toActivityEvent, toArticleSummary, toContributor } from '../mappers.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'

const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]{1,80}$/
const CLAIM_TOKEN_MIN = 16
const CLAIM_TOKEN_MAX = 256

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

    // Links an existing contributor profile to the authenticated account.
    // Ownership is proven by an out-of-band claim token whose SHA-256 digest
    // was stored on the profile (see backend/scripts/issue-claim-token.mjs);
    // the authenticated user id always comes from the verified JWT.
    async linkToAuthUser({ userId, username, claimToken }) {
      if (typeof username !== 'string' || !USERNAME_PATTERN.test(username)) {
        throw badRequest('username is invalid.')
      }
      if (typeof claimToken !== 'string' || claimToken.length < CLAIM_TOKEN_MIN || claimToken.length > CLAIM_TOKEN_MAX) {
        throw badRequest('claimToken is invalid.')
      }

      const target = await getContributorClaimTarget(db, username)
      // Only public profiles can be claimed; private profiles are not linkable.
      if (!target || !target.isPublic) throw notFound('The requested contributor does not exist.')
      if (target.authUserId === userId) {
        const row = await getContributorById(db, target.id)
        return { contributor: toContributor(row) }
      }
      if (target.authUserId) throw conflict('This contributor profile is already linked to an account.')
      if (await getContributorByAuthUserId(db, userId)) {
        throw conflict('This account is already linked to a contributor profile.')
      }

      const claimTokenHash = createHash('sha256').update(claimToken, 'utf8').digest('hex')
      const claimed = await claimContributor(db, { contributorId: target.id, authUserId: userId, claimTokenHash })
      if (!claimed) throw forbidden('The claim token is invalid.')

      const row = await getContributorById(db, target.id)
      return { contributor: toContributor(row) }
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
