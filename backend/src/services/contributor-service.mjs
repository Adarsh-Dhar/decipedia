import { createHash } from 'node:crypto'
import {
  claimContributor,
  createContributor,
  getContributorById,
  getContributorByOwnerAddress,
  getContributorByUsername,
  getContributorByWallet,
  getContributorClaimTarget,
  listContributorTopicStats,
  listContributors,
  listContributorsByIds,
  normalizeWalletAddress,
  updateContributorProfile,
} from '../repositories/contributor-repository.mjs'
import { listArticles } from '../repositories/article-repository.mjs'
import { getReputationBreakdown, listReputationEvents } from '../repositories/reputation-repository.mjs'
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

    // Self-serve signup: provisions a new public contributor profile owned by
    // the authenticated wallet. One profile per wallet; usernames are unique.
    async createProfile({ ownerAddress, username, name, bio }) {
      const owner = normalizeWalletAddress(ownerAddress)
      if (!owner) throw badRequest('walletAddress is invalid.')
      const cleanUsername = typeof username === 'string' ? username.trim().replace(/^@/, '') : ''
      if (!USERNAME_PATTERN.test(cleanUsername)) throw badRequest('username is invalid.')
      const cleanName = typeof name === 'string' ? name.trim().normalize('NFC') : ''
      if (!cleanName || cleanName.length > 80) throw badRequest('name is required and must be 80 characters or fewer.')
      const cleanBio = typeof bio === 'string' ? bio.trim().normalize('NFC') : ''
      if (cleanBio.length > 500) throw badRequest('bio must be 500 characters or fewer.')

      if (await getContributorByOwnerAddress(db, owner)) {
        throw conflict('This wallet is already linked to a contributor profile.')
      }
      if (await getContributorByUsername(db, cleanUsername)) {
        throw conflict('That contributor username is already taken.')
      }

      let row
      try {
        row = await createContributor(db, {
          username: cleanUsername,
          name: cleanName,
          bio: cleanBio || null,
          ownerAddress: owner,
          walletAddress: owner,
        })
      } catch (error) {
        if (error?.code === '23505') throw conflict('That contributor username is already taken.')
        throw error
      }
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

    // Per-topic reputation breakdown for a public contributor profile.
    async getExpertise(username) {
      const contributor = await getContributorByUsername(db, username)
      if (!contributor || !contributor.isPublic) throw notFound('The requested contributor does not exist.')
      const rows = await listContributorTopicStats(db, contributor.id)
      const [reputation, events] = await Promise.all([
        getReputationBreakdown(db, contributor.id),
        listReputationEvents(db, contributor.id, { limit: 50 }),
      ])
      return {
        contributor: { username: contributor.username, name: contributor.name },
        reputation: {
          eventScore: reputation.eventScore,
          eventCount: reputation.eventCount,
          byType: reputation.byType,
          byTopic: reputation.byTopic,
        },
        events: events.map((event) => ({
          id: event.id,
          eventType: event.eventType,
          points: event.points,
          topic: event.topic ? { slug: event.topicSlug, name: event.topic } : null,
          articleSlug: event.articleSlug || null,
          actor: event.actorUsername ? { username: event.actorUsername, name: event.actorName || event.actorUsername } : null,
          detail: event.detail || {},
          createdAt: event.createdAt,
          invalidatedAt: event.invalidatedAt,
        })),
        items: rows.map((row) => ({
          topic: row.topic,
          topicSlug: row.topicSlug,
          articles: row.articles,
          revisions: row.revisions,
          verifiedArticles: row.verifiedArticles,
          reviewsReceived: row.reviewsReceived,
        })),
      }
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
