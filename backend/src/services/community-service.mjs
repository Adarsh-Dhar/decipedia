import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'
import { getContributorById, getContributorByOwnerAddress, getContributorByUsername } from '../repositories/contributor-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import {
  addCommunityArticle,
  deleteMember,
  flagCommunityArticle,
  getCommunityArticle,
  getCommunityById,
  getCommunityBySlug,
  getMembership,
  insertCommunity,
  insertMember,
  listCommunities,
  listCommunitiesForContributor,
  listCommunityArticles,
  listCommunityReviewQueue,
  listMembers,
  removeCommunityArticle,
  reviewCommunityArticle,
  updateMemberRole,
} from '../repositories/community-repository.mjs'
import { findTopicBySlugOrName } from '../repositories/topic-repository.mjs'

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function requireContributor(contributor) {
  if (!contributor) throw badRequest('Link a contributor profile before managing communities.')
  return contributor
}

function cleanSlug(value) {
  const slug = String(value || '').trim().toLowerCase()
  if (!slug || slug.length > 80 || !SLUG_PATTERN.test(slug)) {
    throw badRequest('slug must be lowercase letters, numbers and hyphens (max 80 characters).')
  }
  return slug
}

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'community'
}

function cleanName(value) {
  const name = String(value || '').trim()
  if (!name || name.length > 100) throw badRequest('name must be 1-100 characters.')
  return name
}

function cleanDescription(value) {
  const description = String(value || '').trim()
  if (description.length > 1000) throw badRequest('description must be 1000 characters or fewer.')
  return description
}

function toContributorRef(username, name) {
  return username ? { username, name: name || username } : null
}

function toCommunity(row, viewerRole = null) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    createdById: row.createdById ?? null,
    topic: row.topicName ? { name: row.topicName, slug: row.topicSlug } : null,
    createdBy: toContributorRef(row.createdByUsername, row.createdByName),
    memberCount: row.memberCount ?? 0,
    articleCount: row.articleCount ?? 0,
    viewerRole,
    createdAt: iso(row.createdAt),
  }
}

function toMember(row) {
  return {
    contributorId: row.contributorId,
    role: row.role,
    joinedAt: iso(row.joinedAt),
    contributor: toContributorRef(row.username, row.name),
    ownerAddress: row.ownerAddress || null,
  }
}

function toCuratedArticle(row) {
  return {
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    title: row.title,
    summary: row.summary,
    tags: row.tags || [],
    addedBy: toContributorRef(row.addedByUsername, row.addedByName),
    addedAt: iso(row.addedAt),
    review: row.flaggedAt
      ? { status: 'requested', flaggedAt: iso(row.flaggedAt), flaggedById: row.flaggedById }
      : row.reviewedAt
        ? { status: 'reviewed', reviewedAt: iso(row.reviewedAt), reviewedById: row.reviewedById, note: row.reviewNote || null }
        : { status: 'none' },
  }
}

async function resolveCommunity(db, slugOrId) {
  const raw = String(slugOrId || '').trim()
  if (!raw) throw notFound('The requested community does not exist.')
  const community = UUID_PATTERN.test(raw) ? await getCommunityById(db, raw) : await getCommunityBySlug(db, cleanSlug(raw))
  if (!community) throw notFound('The requested community does not exist.')
  return community
}

async function requireRole(db, community, contributorId, roles) {
  if (!contributorId) throw forbidden('Link a contributor profile to perform this action.')
  if (community.createdById === contributorId) return 'creator'
  const membership = await getMembership(db, community.id, contributorId)
  if (membership && roles.includes(membership.role)) return membership.role
  throw forbidden('Only community stewards can perform this action.')
}

async function requireMember(db, community, contributorId) {
  if (!contributorId) throw forbidden('Join the community before performing this action.')
  if (community.createdById === contributorId) return 'creator'
  const membership = await getMembership(db, community.id, contributorId)
  if (!membership) throw forbidden('Join the community before performing this action.')
  return membership.role
}

export function createCommunityService(db) {
  async function viewerRoleFor(community, ownerAddress) {
    if (!ownerAddress) return null
    const contributor = await getContributorByOwnerAddress(db, ownerAddress)
    if (!contributor) return null
    if (community.createdById === contributor.id) return 'creator'
    const membership = await getMembership(db, community.id, contributor.id)
    return membership?.role || null
  }

  return {
    async list({ cursor: rawCursor, limit = 20 } = {}) {
      const cursor = decodeCursor(rawCursor, 'communities')
      const rows = await listCommunities(db, { cursor, limit })
      const items = rows.slice(0, limit)
      const last = items[items.length - 1]
      return {
        items: items.map((row) => toCommunity(row)),
        nextCursor: rows.length > limit && last
          ? encodeCursor({ k: 'communities', createdAt: last.createdAt, id: last.id })
          : null,
      }
    },

    async getBySlug(slug, { ownerAddress } = {}) {
      const community = await resolveCommunity(db, slug)
      const viewerRole = await viewerRoleFor(community, ownerAddress)
      const [members, articles] = await Promise.all([
        listMembers(db, community.id, { limit: 50 }),
        listCommunityArticles(db, community.id, { limit: 10 }),
      ])
      return {
        community: toCommunity(community, viewerRole),
        stewards: members.filter((m) => m.role === 'steward').map(toMember),
        featuredArticles: articles.slice(0, 10).map(toCuratedArticle),
      }
    },

    async listArticles(slug, { cursor: rawCursor, limit = 20 } = {}) {
      const community = await resolveCommunity(db, slug)
      const cursor = decodeCursor(rawCursor, 'community-articles')
      const rows = await listCommunityArticles(db, community.id, { cursor, limit })
      const items = rows.slice(0, limit)
      const last = items[items.length - 1]
      return {
        items: items.map(toCuratedArticle),
        nextCursor: rows.length > limit && last
          ? encodeCursor({ k: 'community-articles', addedAt: last.addedAt, articleId: last.articleId })
          : null,
      }
    },

    async mine(ownerAddress) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const rows = await listCommunitiesForContributor(db, contributor.id)
      return { items: rows.map((row) => toCommunity(row, row.viewerRole ?? null)) }
    },

    async create(ownerAddress, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const name = cleanName(input.name)
      const slug = cleanSlug(input.slug || slugify(name))
      const description = cleanDescription(input.description)
      let topicId = null
      if (input.topic) {
        const topic = await findTopicBySlugOrName(db, String(input.topic).trim())
        if (!topic) throw badRequest('The requested topic does not exist.')
        topicId = topic.id
      }
      const existing = await getCommunityBySlug(db, slug)
      if (existing) throw conflict('A community with this slug already exists.')
      const inserted = await insertCommunity(db, {
        slug, name, description, topicId, createdById: contributor.id,
      })
      await insertMember(db, inserted.id, contributor.id, 'steward')
      const community = await getCommunityById(db, inserted.id)
      return { community: toCommunity(community, 'creator') }
    },

    async join(ownerAddress, slugOrId) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      const membership = await insertMember(db, community.id, contributor.id, 'member')
      if (!membership) {
        const existing = await getMembership(db, community.id, contributor.id)
        if (existing) return { communityId: community.id, role: existing.role, joined: false }
      }
      return { communityId: community.id, role: membership?.role || 'member', joined: true }
    },

    async leave(ownerAddress, slugOrId) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      if (community.createdById === contributor.id) {
        throw badRequest('The community creator cannot leave. Transfer or archive the community first.')
      }
      const removed = await deleteMember(db, community.id, contributor.id)
      if (!removed) throw notFound('You are not a member of this community.')
      return { communityId: community.id, left: true }
    },

    async setMemberRole(ownerAddress, slugOrId, contributorRef, role) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      if (!['member', 'steward'].includes(role)) throw badRequest('role must be "member" or "steward".')
      const target = UUID_PATTERN.test(String(contributorRef))
        ? await getContributorById(db, contributorRef)
        : await getContributorByUsername(db, String(contributorRef))
      if (!target) throw notFound('The requested contributor does not exist.')
      if (target.id === community.createdById) throw badRequest('The community creator role cannot be changed.')
      await requireRole(db, community, contributor.id, ['steward', 'member'])
      const updated = await updateMemberRole(db, community.id, target.id, role)
      if (!updated) throw notFound('That contributor is not a member of this community.')
      return { communityId: community.id, member: toMember({ ...updated, username: target.username, name: target.name, ownerAddress: target.ownerAddress }) }
    },

    async removeMember(ownerAddress, slugOrId, contributorRef) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      const target = UUID_PATTERN.test(String(contributorRef))
        ? await getContributorById(db, contributorRef)
        : await getContributorByUsername(db, String(contributorRef))
      if (!target) throw notFound('The requested contributor does not exist.')
      if (target.id === community.createdById) throw badRequest('The community creator cannot be removed.')
      await requireRole(db, community, contributor.id, ['steward'])
      const removed = await deleteMember(db, community.id, target.id)
      if (!removed) throw notFound('That contributor is not a member of this community.')
      return { communityId: community.id, contributorId: target.id, removed: true }
    },

    async addArticle(ownerAddress, slugOrId, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      await requireRole(db, community, contributor.id, ['steward'])
      const articleSlug = String(input.articleSlug || '').trim()
      if (!articleSlug) throw badRequest('articleSlug is required.')
      const article = await getArticleBySlug(db, articleSlug)
      if (!article) throw notFound('The requested article does not exist.')
      const added = await addCommunityArticle(db, {
        communityId: community.id, articleId: article.id, addedById: contributor.id,
      })
      if (!added) {
        const existing = await getCommunityArticle(db, community.id, article.id)
        if (existing) return { item: toCuratedArticle(existing), added: false }
      }
      const item = await getCommunityArticle(db, community.id, article.id)
      return { item: toCuratedArticle(item), added: true }
    },

    async removeArticle(ownerAddress, slugOrId, articleSlug) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      await requireRole(db, community, contributor.id, ['steward'])
      const article = await getArticleBySlug(db, String(articleSlug || '').trim())
      if (!article) throw notFound('The requested article does not exist.')
      const removed = await removeCommunityArticle(db, community.id, article.id)
      if (!removed) throw notFound('That article is not curated by this community.')
      return { articleId: article.id, removed: true }
    },

    async flagForReview(ownerAddress, slugOrId, articleSlug) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      await requireMember(db, community, contributor.id)
      const article = await getArticleBySlug(db, String(articleSlug || '').trim())
      if (!article) throw notFound('The requested article does not exist.')
      const item = await getCommunityArticle(db, community.id, article.id)
      if (!item) throw notFound('That article is not curated by this community.')
      const flagged = await flagCommunityArticle(db, {
        communityId: community.id, articleId: article.id, flaggedById: contributor.id,
      })
      if (!flagged) throw notFound('That article is not curated by this community.')
      return { item: toCuratedArticle(await getCommunityArticle(db, community.id, article.id)) }
    },

    async reviewArticle(ownerAddress, slugOrId, articleSlug, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      await requireRole(db, community, contributor.id, ['steward'])
      const article = await getArticleBySlug(db, String(articleSlug || '').trim())
      if (!article) throw notFound('The requested article does not exist.')
      const item = await getCommunityArticle(db, community.id, article.id)
      if (!item) throw notFound('That article is not curated by this community.')
      const note = String(input.note || '').trim()
      if (note.length > 1000) throw badRequest('note must be 1000 characters or fewer.')
      const reviewed = await reviewCommunityArticle(db, {
        communityId: community.id, articleId: article.id, reviewedById: contributor.id, note,
      })
      if (!reviewed) throw notFound('That article is not curated by this community.')
      return { item: toCuratedArticle(await getCommunityArticle(db, community.id, article.id)) }
    },

    async reviewQueue(ownerAddress, slugOrId) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const community = await resolveCommunity(db, slugOrId)
      await requireRole(db, community, contributor.id, ['steward'])
      const rows = await listCommunityReviewQueue(db, community.id)
      return { items: rows.map(toCuratedArticle) }
    },

    async members(slugOrId) {
      const community = await resolveCommunity(db, slugOrId)
      const rows = await listMembers(db, community.id)
      return { items: rows.map(toMember) }
    },
  }
}
