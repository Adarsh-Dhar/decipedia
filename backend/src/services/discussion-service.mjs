import {
  getArticleAuthorAddress,
  getDiscussion,
  getDiscussionParent,
  getDiscussionReport,
  insertDiscussion,
  insertDiscussionReport,
  insertModerationAction,
  isModerator,
  listDiscussionReports,
  listDiscussionsForArticle,
  setDiscussionModerationStatus,
  softDeleteDiscussion,
  transitionDiscussionReport,
} from '../repositories/discussion-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { revisionExistsForArticle } from '../repositories/revision-repository.mjs'
import { notificationEnabled } from '../repositories/account-repository.mjs'
import { recordReputationEvent } from './reputation-service.mjs'
import { recordEngagementForActor } from './analytics-service.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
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

const REPORT_STATUSES = new Set(['open', 'resolved', 'dismissed', 'all'])
const MODERATION_ACTIONS = new Set(['hide', 'restore'])

function toReport(row) {
  return {
    id: row.id,
    discussionId: row.discussionId,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    reason: row.reason,
    details: row.details,
    status: row.status,
    discussionStatus: row.discussionStatus,
    discussionBody: row.discussionBody,
    reporter: row.reporterUsername ? { username: row.reporterUsername, name: row.reporterName || row.reporterUsername } : null,
    resolvedBy: row.resolvedByAddress || null,
    resolvedAt: row.resolvedAt ? iso(row.resolvedAt) : null,
    resolutionNote: row.resolutionNote || null,
    createdAt: iso(row.createdAt),
  }
}

export function createDiscussionService(db, { notify } = {}) {
  async function notifyIfEnabled(recipientAddress, flag, params) {
    if (typeof notify !== 'function' || !recipientAddress) return
    if (!(await notificationEnabled(db, recipientAddress, flag))) return
    await notify(params)
  }

  async function requireModerator(ownerAddress) {
    if (!(await isModerator(db, ownerAddress))) {
      throw forbidden('Moderator privileges are required for this action.')
    }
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

      // Small credit for constructive discussion participation.
      if (contributor?.id) {
        await recordReputationEvent(db, {
          contributorId: contributor.id,
          eventType: 'discussion_participation',
          articleId: article.id,
          idempotencyKey: `discussion_participation:${id}`,
          detail: { discussionId: id, reply: Boolean(parentId) },
        })
      }

      const row = await getDiscussion(db, id)
      // Server-side engagement counter — client-submitted events are not
      // trusted for this metric.
      await recordEngagementForActor(db, { articleId: article.id, event: 'discussion', actorKey: ownerAddress })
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

    // Moderator inbox: reports filtered by status (default 'open').
    async listReports(ownerAddress, { status = 'open', limit = 50 } = {}) {
      await requireModerator(ownerAddress)
      const filter = typeof status === 'string' && REPORT_STATUSES.has(status) ? status : 'open'
      const bounded = Math.min(Math.max(Number(limit) || 50, 1), 200)
      const rows = await listDiscussionReports(db, { status: filter, limit: bounded })
      return { items: rows.map(toReport) }
    },

    // Moderator: hide a visible discussion or restore a hidden one. Every
    // action is appended to the moderation log with the actor identity. The
    // visibility change and the audit insert commit together: if either
    // fails, both roll back.
    async moderateDiscussion(ownerAddress, rawId, input) {
      await requireModerator(ownerAddress)
      if (!UUID_PATTERN.test(rawId)) throw notFound('The requested discussion does not exist.')
      const action = typeof input?.action === 'string' ? input.action : ''
      if (!MODERATION_ACTIONS.has(action)) throw badRequest('action must be hide or restore.')
      const discussion = await getDiscussion(db, rawId)
      if (!discussion) throw notFound('The requested discussion does not exist.')
      if (discussion.status === 'deleted') throw conflict('A deleted discussion cannot be moderated.')

      // Validate the optional report before any mutation so a bad reportId
      // cannot leave the discussion hidden without an audit record.
      let reportId = null
      if (typeof input?.reportId === 'string' && input.reportId) {
        if (!UUID_PATTERN.test(input.reportId)) throw badRequest('reportId is invalid.')
        const report = await getDiscussionReport(db, input.reportId)
        if (!report || report.discussionId !== discussion.id) throw notFound('The requested report does not exist.')
        reportId = report.id
      }

      const status = action === 'hide' ? 'hidden' : 'visible'
      const run = typeof db.withTransaction === 'function'
        ? db.withTransaction
        : async (callback) => callback(db)
      return run(async (client) => {
        const updated = await setDiscussionModerationStatus(client, { id: discussion.id, status })
        if (!updated) throw conflict(`This discussion is already ${status === 'hidden' ? 'hidden' : 'visible'}.`)
        await insertModerationAction(client, {
          discussionId: discussion.id,
          reportId,
          action: status === 'hidden' ? 'hidden' : 'restored',
          actorAddress: ownerAddress,
        })
        return { discussion: { id: discussion.id, status } }
      })
    },

    // Moderator: mark an open report resolved.
    async resolveReport(ownerAddress, rawId, input) {
      return transitionReport(ownerAddress, rawId, 'resolved', input)
    },

    // Moderator: mark an open report dismissed.
    async dismissReport(ownerAddress, rawId, input) {
      return transitionReport(ownerAddress, rawId, 'dismissed', input)
    },
  }

  async function transitionReport(ownerAddress, rawId, status, input) {
    await requireModerator(ownerAddress)
    if (!UUID_PATTERN.test(rawId)) throw notFound('The requested report does not exist.')
    const report = await getDiscussionReport(db, rawId)
    if (!report) throw notFound('The requested report does not exist.')
    if (report.status !== 'open') throw conflict('This report has already been decided.')
    const note = typeof input?.note === 'string' ? input.note.trim().normalize('NFC') : ''
    if (note.length > 1000) throw badRequest('note must be 1000 characters or fewer.')
    const updated = await transitionDiscussionReport(db, {
      id: report.id,
      status,
      moderatorAddress: ownerAddress,
      note: note || null,
    })
    if (!updated) throw conflict('This report has already been decided.')
    return { report: { id: report.id, discussionId: report.discussionId, status, resolvedBy: ownerAddress } }
  }
}
