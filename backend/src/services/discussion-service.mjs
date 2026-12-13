import {
  getArticleAuthorAddress,
  getDiscussion,
  getDiscussionParent,
  insertDiscussion,
  insertDiscussionReport,
  listDiscussionsForArticle,
  softDeleteDiscussion,
} from '../repositories/discussion-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { revisionExistsForArticle } from '../repositories/revision-repository.mjs'
import { notificationEnabled } from '../repositories/account-repository.mjs'
import { badRequest, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const REASONS = new Set(['spam', 'harassment', 'misinformation', 'off_topic', 'other'])
const MAX_BODY = 5000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function toDiscussion(row) {
  return {
    id: row.id,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    revisionId: row.revisionId ?? null,
    parentId: row.parentId ?? null,
    body: row.status === 'deleted' ? '[deleted]' : row.body,
    status: row.status,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    author: row.authorUsername
      ? { username: row.authorUsername, name: row.authorName || row.authorUsername }
      : null,
  }
}

function cleanBody(value) {
  if (typeof value !== 'string') throw badRequest('body must be a string.')
  const body = value.trim().normalize('NFC')
  if (!body) throw badRequest('body is required.')
  if (body.length > MAX_BODY) throw badRequest(`body must be ${MAX_BODY} characters or fewer.`)
  return body
}

export function createDiscussionService(db, { notify } = {}) {
  async function notifyIfEnabled(recipientAddress, flag, params) {
    if (typeof notify !== 'function' || !recipientAddress) return
    if (!(await notificationEnabled(db, recipientAddress, flag))) return
    await notify(params)
  }

  async function contributorFor(ownerAddress) {
    return getContributorByOwnerAddress(db, ownerAddress)
  }

  return {
    async listForArticle(slug, { limit = 100 } = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const rows = await listDiscussionsForArticle(db, article.id, { limit })
      return { items: rows.map(toDiscussion), articleSlug: article.slug }
    },

    async create(ownerAddress, slug, input) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const contributor = await contributorFor(ownerAddress)
      const body = cleanBody(input?.body)

      let parentId = null
      if (input?.parentId !== undefined && input.parentId !== null && input.parentId !== '') {
        if (typeof input.parentId !== 'string' || !UUID_PATTERN.test(input.parentId)) {
          throw badRequest('parentId is invalid.')
        }
        const parent = await getDiscussionParent(db, article.id, input.parentId)
        if (!parent) throw notFound('The parent discussion does not exist.')
        parentId = parent.id
      }

      // revisionId, when provided, must be a UUID belonging to this article.
      let revisionId = null
      if (typeof input?.revisionId === 'string' && input.revisionId) {
        if (!UUID_PATTERN.test(input.revisionId)) throw badRequest('revisionId is invalid.')
        if (!(await revisionExistsForArticle(db, article.id, input.revisionId))) {
          throw notFound('The requested revision does not exist.')
        }
        revisionId = input.revisionId
      }

      const id = await insertDiscussion(db, {
        articleId: article.id,
        revisionId,
        parentId,
        authorContributorId: contributor?.id ?? null,
        authorAddress: ownerAddress,
        body,
      })

      // Notify the parent comment author and/or the article author about the
      // reply, respecting their discussion-reply preference.
      const articleAuthor = await getArticleAuthorAddress(db, article.id)
      const recipients = new Map()
      if (parentId) {
        const parent = await getDiscussion(db, parentId)
        if (parent?.authorAddress && parent.authorAddress !== ownerAddress) {
          recipients.set(parent.authorAddress, 'Someone replied to your comment')
        }
      }
      if (articleAuthor?.ownerAddress && articleAuthor.ownerAddress !== ownerAddress && !recipients.has(articleAuthor.ownerAddress)) {
        recipients.set(articleAuthor.ownerAddress, 'New discussion on your article')
      }
      for (const [address, title] of recipients) {
        await notifyIfEnabled(address, 'notify_discussion_replies', {
          recipientAddress: address,
          title,
          body: `${contributor?.username ? `@${contributor.username}` : 'A contributor'} commented on “${article.title || slug}”.`,
          targetUrl: `/articles/${article.slug}/discussion`,
        })
      }

      const row = await getDiscussion(db, id)
      return { discussion: toDiscussion({ ...row, authorUsername: contributor?.username ?? null, authorName: contributor?.name ?? null }) }
    },

    async remove(ownerAddress, rawId) {
      if (!UUID_PATTERN.test(rawId)) throw notFound('The requested discussion does not exist.')
      const discussion = await getDiscussion(db, rawId)
      if (!discussion) throw notFound('The requested discussion does not exist.')
      const contributor = await contributorFor(ownerAddress)
      const removed = await softDeleteDiscussion(db, {
        id: discussion.id,
        authorAddress: ownerAddress,
        authorContributorId: contributor?.id ?? null,
      })
      if (!removed) throw notFound('The requested discussion does not exist.')
      return { deleted: true }
    },

    async report(ownerAddress, rawId, input) {
      if (!UUID_PATTERN.test(rawId)) throw notFound('The requested discussion does not exist.')
      const discussion = await getDiscussion(db, rawId)
      if (!discussion) throw notFound('The requested discussion does not exist.')
      if (discussion.status === 'deleted') throw badRequest('This discussion is no longer available.')
      const contributor = await contributorFor(ownerAddress)
      const reason = typeof input?.reason === 'string' ? input.reason : ''
      if (!REASONS.has(reason)) throw badRequest(`reason must be one of: ${[...REASONS].join(', ')}.`)
      const details = typeof input?.details === 'string' ? input.details.trim().normalize('NFC') : ''
      if (details.length > 1000) throw badRequest('details must be 1000 characters or fewer.')
      const id = await insertDiscussionReport(db, {
        discussionId: discussion.id,
        reporterContributorId: contributor?.id ?? null,
        reporterAddress: ownerAddress,
        reason,
        details,
      })
      return { report: { id, discussionId: discussion.id, reason, status: 'open' } }
    },
  }
}
