import {
  followAccountArticle,
  followAccountContributor,
  getDigestSend,
  isArticleFollowed,
  isContributorFollowed,
  listAccountArticleFollows,
  listAccountContributorFollows,
  listFollowedArticleRevisions,
  listFollowedContributorRevisions,
  listFollowedTopicRevisions,
  recordDigestSend,
  unfollowAccountArticle,
  unfollowAccountContributor,
} from '../repositories/follow-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getContributorById, getContributorByUsername, getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { notificationEnabled } from '../repositories/account-repository.mjs'
import { recordEngagementForActor } from './analytics-service.mjs'
import { badRequest, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function toArticleFollow(row) {
  return {
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    title: row.title,
    summary: row.summary,
    tags: row.tags || [],
    followedAt: iso(row.followedAt),
  }
}

function toContributorFollow(row) {
  return {
    contributorId: row.contributorId,
    username: row.username,
    name: row.name,
    bio: row.bio || null,
    followedAt: iso(row.followedAt),
  }
}

function isoWeek(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7)
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function weekStart(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() - (day - 1))
  return d
}

export function createFollowService(db, { notify } = {}) {
  return {
    async listArticleFollows(ownerAddress) {
      const rows = await listAccountArticleFollows(db, ownerAddress)
      return { items: rows.map(toArticleFollow) }
    },

    async followArticle(ownerAddress, slug, following = true) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      if (following) {
        // followAccountArticle returns a row only when the follow row was
        // actually inserted — re-following an already-followed article is a
        // no-op and must not count as new engagement.
        const inserted = await followAccountArticle(db, ownerAddress, article.id)
        if (inserted) {
          await recordEngagementForActor(db, { articleId: article.id, event: 'follow', actorKey: ownerAddress })
        }
        return { articleSlug: article.slug, following: true }
      }
      const removed = await unfollowAccountArticle(db, ownerAddress, article.id)
      if (!removed) throw notFound('You are not following this article.')
      return { articleSlug: article.slug, following: false }
    },

    async listContributorFollows(ownerAddress) {
      const rows = await listAccountContributorFollows(db, ownerAddress)
      return { items: rows.map(toContributorFollow) }
    },

    async followContributor(ownerAddress, usernameOrId, following = true) {
      const raw = String(usernameOrId || '').trim()
      const contributor = UUID_PATTERN.test(raw)
        ? await getContributorById(db, raw)
        : await getContributorByUsername(db, raw)
      if (!contributor) throw notFound('The requested contributor does not exist.')
      if (following) {
        await followAccountContributor(db, ownerAddress, contributor.id)
        return { contributorId: contributor.id, username: contributor.username, following: true }
      }
      const removed = await unfollowAccountContributor(db, ownerAddress, contributor.id)
      if (!removed) throw notFound('You are not following this contributor.')
      return { contributorId: contributor.id, username: contributor.username, following: false }
    },

    async isFollowing(ownerAddress, { articleSlug, contributorUsername } = {}) {
      const result = { article: null, contributor: null }
      if (articleSlug) {
        const article = await getArticleBySlug(db, articleSlug)
        if (article) result.article = await isArticleFollowed(db, ownerAddress, article.id)
      }
      if (contributorUsername) {
        const contributor = await getContributorByUsername(db, contributorUsername)
        if (contributor) result.contributor = await isContributorFollowed(db, ownerAddress, contributor.id)
      }
      return result
    },

    // Weekly digest: revisions from followed topics, articles and contributors
    // over the last 7 days. `send: true` delivers one digest notification per
    // ISO week when the notify_digest preference allows it.
    async digest(ownerAddress, { send = false } = {}) {
      const since = weekStart().toISOString()
      const [articles, contributors, topics] = await Promise.all([
        listFollowedArticleRevisions(db, ownerAddress, { since }),
        listFollowedContributorRevisions(db, ownerAddress, { since }),
        listFollowedTopicRevisions(db, ownerAddress, { since }),
      ])
      const seen = new Set()
      const items = []
      for (const row of [...articles, ...contributors, ...topics]) {
        const key = `${row.articleSlug}#${row.revisionNumber}`
        if (seen.has(key)) continue
        seen.add(key)
        items.push({
          articleSlug: row.articleSlug,
          title: row.title,
          revisionNumber: row.revisionNumber,
          revisionSummary: row.revisionSummary || '',
          createdAt: iso(row.createdAt),
          author: row.authorName ? { username: row.authorUsername, name: row.authorName } : null,
          via: articles.includes(row) ? 'article' : contributors.includes(row) ? 'contributor' : 'topic',
          topicName: row.topicName || null,
        })
      }
      items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))

      const week = isoWeek()
      const alreadySent = await getDigestSend(db, ownerAddress, week)
      const enabled = await notificationEnabled(db, ownerAddress, 'notify_digest')
      let sent = false
      let notification = null
      if (send && enabled && !alreadySent && items.length > 0 && typeof notify === 'function') {
        notification = await notify({
          recipientAddress: ownerAddress,
          title: `Your weekly digest — ${items.length} update${items.length === 1 ? '' : 's'}`,
          body: items.slice(0, 5).map((item) => `${item.title} (rev ${item.revisionNumber})`).join('; ') + (items.length > 5 ? `; and ${items.length - 5} more` : ''),
          targetUrl: '/notifications',
        })
        await recordDigestSend(db, ownerAddress, week, items.length)
        sent = true
      }
      return {
        week,
        since,
        itemCount: items.length,
        items: items.slice(0, 50),
        sent,
        alreadySentThisWeek: Boolean(alreadySent),
        notificationsEnabled: enabled,
      }
    },
  }
}
