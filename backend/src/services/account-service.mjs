import {
  addAccountBookmark,
  deleteAccountDraft,
  getAccountPreferences,
  listAccountBookmarks,
  listAccountDrafts,
  removeAccountBookmark,
  setAccountPreferences,
  upsertAccountDraft,
} from '../repositories/account-repository.mjs'
import { badRequest, notFound } from '../http.mjs'

const THEMES = new Set(['light', 'dark', 'system'])
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function cleanText(value, field, max) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw badRequest(`${field} must be a string.`)
  const normalized = value.trim().normalize('NFC')
  if (normalized.length > max) throw badRequest(`${field} must be ${max} characters or fewer.`)
  return normalized
}

function cleanStringList(value, field, maxItems = 30, maxLength = 500) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw badRequest(`${field} must be an array.`)
  if (value.length > maxItems) throw badRequest(`${field} must contain at most ${maxItems} items.`)
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') throw badRequest(`${field} entries must be strings.`)
    const normalized = item.trim().normalize('NFC')
    if (!normalized) continue
    if (normalized.length > maxLength) throw badRequest(`${field} entries must be ${maxLength} characters or fewer.`)
    out.push(normalized)
  }
  return [...new Set(out)]
}

function draftId(raw) {
  let id
  try { id = decodeURIComponent(raw) } catch { throw notFound('The requested draft does not exist.') }
  if (!UUID_PATTERN.test(id)) throw notFound('The requested draft does not exist.')
  return id
}

function articleSlug(raw) {
  let slug
  try { slug = decodeURIComponent(raw) } catch { throw notFound('The requested bookmark does not exist.') }
  if (!SLUG_PATTERN.test(slug) || slug.length > 160) throw notFound('The requested bookmark does not exist.')
  return slug
}

function toDraft(row) {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    topic: row.topic,
    tags: row.tags || [],
    references: row.referenceUrls || [],
    content: row.content,
    articleSlug: row.articleSlug || null,
    savedAt: row.savedAt ? new Date(row.savedAt).toISOString() : null,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  }
}

export function createAccountService(db) {
  return {
    async listDrafts(ownerAddress) {
      const rows = await listAccountDrafts(db, ownerAddress)
      return { items: rows.map(toDraft) }
    },

    async saveDraft(ownerAddress, rawId, input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('The request body must be a JSON object.')
      const id = draftId(rawId)
      const articleSlugValue = input.articleSlug === undefined || input.articleSlug === null || input.articleSlug === ''
        ? null
        : articleSlug(String(input.articleSlug))
      const row = await upsertAccountDraft(db, ownerAddress, {
        id,
        title: cleanText(input.title, 'title', 160),
        summary: cleanText(input.summary, 'summary', 320),
        topic: cleanText(input.topic, 'topic', 120),
        tags: cleanStringList(input.tags, 'tags', 30, 80),
        referenceUrls: cleanStringList(input.references ?? input.referenceUrls, 'references', 30, 500),
        content: cleanText(input.content, 'content', 200_000),
        articleSlug: articleSlugValue,
      })
      if (!row) throw notFound('The requested draft does not exist.')
      return { draft: toDraft(row) }
    },

    async deleteDraft(ownerAddress, rawId) {
      const removed = await deleteAccountDraft(db, ownerAddress, draftId(rawId))
      if (!removed) throw notFound('The requested draft does not exist.')
      return { deleted: true }
    },

    async listBookmarks(ownerAddress) {
      const slugs = await listAccountBookmarks(db, ownerAddress)
      return { items: slugs }
    },

    async addBookmark(ownerAddress, input) {
      const slug = articleSlug(String(input?.articleSlug || ''))
      await addAccountBookmark(db, ownerAddress, slug)
      return { articleSlug: slug, saved: true }
    },

    async removeBookmark(ownerAddress, rawSlug) {
      await removeAccountBookmark(db, ownerAddress, articleSlug(rawSlug))
      return { articleSlug: articleSlug(rawSlug), saved: false }
    },

    async getPreferences(ownerAddress) {
      const row = await getAccountPreferences(db, ownerAddress)
      return {
        theme: row?.theme || 'system',
        notifyArticleUpdates: row?.notifyArticleUpdates !== false,
        notifyReviewActivity: row?.notifyReviewActivity !== false,
        notifyDiscussionReplies: row?.notifyDiscussionReplies !== false,
        notifyFollowedTopics: row?.notifyFollowedTopics !== false,
      }
    },

    async setPreferences(ownerAddress, input) {
      if (!input || typeof input.theme !== 'string' || !THEMES.has(input.theme)) {
        throw badRequest('theme must be one of: light, dark, system.')
      }
      const flags = {}
      for (const [field, column] of [
        ['notifyArticleUpdates', 'notify_article_updates'],
        ['notifyReviewActivity', 'notify_review_activity'],
        ['notifyDiscussionReplies', 'notify_discussion_replies'],
        ['notifyFollowedTopics', 'notify_followed_topics'],
      ]) {
        if (input[field] !== undefined) {
          if (typeof input[field] !== 'boolean') throw badRequest(`${field} must be a boolean.`)
          flags[column] = input[field]
        }
      }
      // Preserve existing flag values for fields the client did not send.
      const existing = await getAccountPreferences(db, ownerAddress)
      const row = await setAccountPreferences(db, ownerAddress, {
        theme: input.theme,
        notifyArticleUpdates: flags.notify_article_updates ?? existing?.notifyArticleUpdates ?? true,
        notifyReviewActivity: flags.notify_review_activity ?? existing?.notifyReviewActivity ?? true,
        notifyDiscussionReplies: flags.notify_discussion_replies ?? existing?.notifyDiscussionReplies ?? true,
        notifyFollowedTopics: flags.notify_followed_topics ?? existing?.notifyFollowedTopics ?? true,
      })
      return {
        theme: row.theme,
        notifyArticleUpdates: row.notifyArticleUpdates !== false,
        notifyReviewActivity: row.notifyReviewActivity !== false,
        notifyDiscussionReplies: row.notifyDiscussionReplies !== false,
        notifyFollowedTopics: row.notifyFollowedTopics !== false,
      }
    },
  }
}
