import { createHash } from 'node:crypto'
import {
  claimContributor,
  getContributorById,
  getContributorByOwnerAddress,
  getContributorByUsername,
  getContributorByWallet,
  getContributorClaimTarget,
  listContributors,
  listContributorsByIds,
  normalizeWalletAddress,
  updateContributorProfile,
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

    async getByOwnerAddress(ownerAddress) {
      return getContributorByOwnerAddress(db, ownerAddress)
    },

    async getProfile(ownerAddress) {
      return getContributorByOwnerAddress(db, ownerAddress)
    },

    async updateProfile({ ownerAddress, name, bio }) {
      const row = await updateContributorProfile(db, { ownerAddress, name, bio })
      if (!row) throw notFound('Link a contributor profile before editing it.')
      const full = await getContributorById(db, row.id)
      return { contributor: toContributor(full || row) }
    },

    // Links an existing contributor profile to the connected wallet.
    // Ownership is proven by an out-of-band claim token whose SHA-256 digest
    // was stored on the profile (see backend/scripts/issue-claim-token.mjs);
    // the wallet address always comes from the verified bearer token.
    async linkToWallet({ walletAddress, username, claimToken }) {
      const ownerAddress = normalizeWalletAddress(walletAddress)
      if (!ownerAddress) throw badRequest('walletAddress is invalid.')
      if (typeof username !== 'string' || !USERNAME_PATTERN.test(username)) {
        throw badRequest('username is invalid.')
      }
      if (typeof claimToken !== 'string' || claimToken.length < CLAIM_TOKEN_MIN || claimToken.length > CLAIM_TOKEN_MAX) {
        throw badRequest('claimToken is invalid.')
      }

      const target = await getContributorClaimTarget(db, username)
      // Only public profiles can be claimed; private profiles are not linkable.
      if (!target || !target.isPublic) throw notFound('The requested contributor does not exist.')
      if (target.ownerAddress && target.ownerAddress.toLowerCase() === ownerAddress) {
        const row = await getContributorById(db, target.id)
        return { contributor: toContributor(row) }
      }
      if (target.ownerAddress) throw conflict('This contributor profile is already linked to a wallet.')
      if (await getContributorByOwnerAddress(db, ownerAddress)) {
        throw conflict('This wallet is already linked to a contributor profile.')
      }

      const claimTokenHash = createHash('sha256').update(claimToken, 'utf8').digest('hex')
      const claimed = await claimContributor(db, { contributorId: target.id, ownerAddress, claimTokenHash })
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
