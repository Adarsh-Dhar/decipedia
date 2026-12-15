import {
  addAccountBookmark,
  createAccountBookmarkCollection,
  deleteAccountBookmarkCollection,
  deleteAccountDraft,
  followAccountTopic,
  getAccountPreferences,
  getSharedBookmarkCollection,
  listAccountBookmarkCollections,
  listAccountBookmarks,
  listAccountDrafts,
  listAccountTopicFollows,
  removeAccountBookmark,
  setAccountPreferences,
  unfollowAccountTopic,
  updateAccountBookmark,
  updateAccountBookmarkCollection,
  upsertAccountDraft,
  upsertAccountReadingProgress,
  listAccountReadingProgress,
} from '../repositories/account-repository.mjs'
import { randomUUID } from 'node:crypto'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { recordEngagementForActor } from './analytics-service.mjs'
import { findTopicBySlugOrName } from '../repositories/topic-repository.mjs'
import { listAccountBookmarkCollections as listCollectionsRepo } from '../repositories/account-repository.mjs'
import { badRequest, conflict, notFound } from '../http.mjs'
import { buildPdf } from '../pdf.mjs'

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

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

function uuidParam(raw, what = 'resource') {
  let id
  try { id = decodeURIComponent(String(raw)) } catch { throw notFound(`The requested ${what} does not exist.`) }
  if (!UUID_PATTERN.test(id)) throw notFound(`The requested ${what} does not exist.`)
  return id
}

function collectionIdParam(raw) {
  if (typeof raw !== 'string' || !UUID_PATTERN.test(raw)) throw badRequest('collectionId must be a valid collection id.')
  return raw
}

async function requireOwnedCollection(db, ownerAddress, collectionId) {
  const collections = await listCollectionsRepo(db, ownerAddress)
  if (!collections.some((row) => row.id === collectionId)) {
    throw notFound('The requested collection does not exist.')
  }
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

function collectionName(raw) {
  const name = cleanText(raw, 'name', 80)
  if (!name) throw badRequest('name is required.')
  return name
}

function collectionDescription(raw) {
  return cleanText(raw, 'description', 500)
}

function bookmarkProgress(raw) {
  if (raw === undefined || raw === null) return null
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw badRequest('progress must be an integer between 0 and 100.')
  }
  return value
}

function toBookmarkItem(row) {
  return {
    articleSlug: row.articleSlug,
    collectionId: row.collectionId,
    collectionName: row.collectionName,
    readAt: row.readAt,
    progress: row.progress,
    savedAt: row.savedAt,
    article: row.article
      ? {
          slug: row.article.slug,
          title: row.article.title,
          summary: row.article.summary,
          topic: row.article.topic,
          topicSlug: row.article.topicSlug,
          status: row.article.status,
          updatedAt: row.article.updatedAt,
        }
      : null,
  }
}

function toCollection(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    shareToken: row.shareToken || null,
    shared: Boolean(row.shareToken),
    articleCount: Number(row.articleCount) || 0,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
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
      const rows = await listAccountBookmarks(db, ownerAddress)
      return { items: rows.map(toBookmarkItem) }
    },

    // Exports the saved list as JSON, Markdown, HTML or PDF. Optionally scoped
    // to a single collection owned by the same wallet.
    async exportBookmarks(ownerAddress, format = 'json', { collectionId = null } = {}) {
      const fmt = String(format || 'json').toLowerCase()
      if (!['json', 'md', 'html', 'pdf'].includes(fmt)) throw badRequest('format must be one of: json, md, html, pdf.')
      if (collectionId) await requireOwnedCollection(db, ownerAddress, collectionId)
      const rows = await listAccountBookmarks(db, ownerAddress, { collectionId })
      const items = rows.map(toBookmarkItem)
      const exportedAt = new Date().toISOString()
      const title = collectionId ? `Saved articles — collection` : 'Saved articles'

      if (fmt === 'md') {
        const lines = [`# ${title}`, '']
        for (const item of items) {
          const itemTitle = item.article?.title || item.articleSlug
          const summary = item.article?.summary ? ` — ${item.article.summary}` : ''
          const progress = item.progress !== null ? ` (${item.progress}% read)` : ''
          lines.push(`- [${itemTitle}](/articles/${item.articleSlug})${summary}${progress}`)
        }
        return { format: 'md', contentType: 'text/markdown; charset=utf-8', content: `${lines.join('\n')}\n` }
      }
      if (fmt === 'html') {
        const itemsHtml = items.map((item) => {
          const itemTitle = item.article?.title || item.articleSlug
          const summary = item.article?.summary ? `<br><small>${escapeHtml(item.article.summary)}</small>` : ''
          return `<li><a href="/articles/${escapeHtml(item.articleSlug)}">${escapeHtml(itemTitle)}</a>${summary}</li>`
        }).join('\n')
        const content = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body>\n<h1>${escapeHtml(title)}</h1>\n<p><small>Exported ${escapeHtml(exportedAt)} · Decipedia</small></p>\n<ul>\n${itemsHtml}\n</ul>\n</body></html>`
        return { format: 'html', contentType: 'text/html; charset=utf-8', content }
      }
      if (fmt === 'pdf') {
        const lines = [{ text: title, size: 16, gapBefore: 10 }, { text: `Exported ${exportedAt}`, size: 9 }, { text: '', gapBefore: 8 }]
        for (const item of items) {
          const itemTitle = item.article?.title || item.articleSlug
          lines.push({ text: `• ${itemTitle} — /articles/${item.articleSlug}`, size: 10 })
        }
        return { format: 'pdf', contentType: 'application/pdf', content: buildPdf({ title: 'Decipedia Saved Articles', lines }) }
      }
      return { format: 'json', contentType: 'application/json; charset=utf-8', exportedAt, items }
    },

    async addBookmark(ownerAddress, input) {
      const slug = articleSlug(String(input?.articleSlug || ''))
      // The FK rejects unknown slugs at the database level too; checking here
      // gives a clean 404 instead of a constraint error.
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const collectionId = input?.collectionId ? collectionIdParam(input.collectionId) : null
      if (collectionId) await requireOwnedCollection(db, ownerAddress, collectionId)
      const { inserted } = await addAccountBookmark(db, ownerAddress, slug, { collectionId })
      // A save only counts the first time the article is bookmarked; re-saves
      // and collection moves are not new engagement.
      if (inserted) {
        await recordEngagementForActor(db, { articleId: article.id, event: 'save', actorKey: ownerAddress })
      }
      return { articleSlug: slug, saved: true }
    },

    async updateBookmark(ownerAddress, rawSlug, input) {
      const slug = articleSlug(rawSlug)
      const collectionId = input?.collectionId === undefined ? undefined
        : input.collectionId === null ? null
        : collectionIdParam(input.collectionId)
      if (collectionId) await requireOwnedCollection(db, ownerAddress, collectionId)
      const progress = bookmarkProgress(input?.progress)
      const read = typeof input?.read === 'boolean' ? input.read : undefined
      const updated = await updateAccountBookmark(db, ownerAddress, slug, {
        ...(collectionId !== undefined ? { collectionId } : {}),
        ...(read !== undefined ? { read } : {}),
        ...(progress !== null ? { progress } : {}),
      })
      if (!updated) throw notFound('The requested bookmark does not exist.')
      // Keep the account-level reading-progress record in step with the
      // bookmark. Best-effort: the bookmark update must not fail if the
      // progress table is unavailable (e.g. migration not yet applied).
      if (progress !== null) {
        await upsertAccountReadingProgress(db, ownerAddress, slug, { progress, read }).catch(() => null)
      }
      // Completion counts once: the first time reading progress reaches 100%.
      if (progress === 100 && updated.previousProgress !== 100) {
        const article = await getArticleBySlug(db, slug)
        if (article) {
          await recordEngagementForActor(db, { articleId: article.id, event: 'completion', actorKey: ownerAddress })
        }
      }
      return { articleSlug: slug, updated: true }
    },

    async removeBookmark(ownerAddress, rawSlug) {
      await removeAccountBookmark(db, ownerAddress, articleSlug(rawSlug))
      return { articleSlug: articleSlug(rawSlug), saved: false }
    },

    // Account-level reading progress, independent of bookmarks. Offline
    // reading syncs here so progress is recorded even for articles that
    // were never saved — downloading an article offline must not
    // implicitly bookmark it. When a bookmark does exist its progress is
    // kept in step, but no bookmark is ever created by this path.
    async listReadingProgress(ownerAddress) {
      const rows = await listAccountReadingProgress(db, ownerAddress)
      return {
        items: rows.map((row) => ({
          articleSlug: row.articleSlug,
          progress: row.progress,
          readAt: row.readAt ? new Date(row.readAt).toISOString() : null,
          updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
        })),
      }
    },

    async updateReadingProgress(ownerAddress, input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw badRequest('The request body must be a JSON object.')
      }
      const slug = articleSlug(String(input.articleSlug || ''))
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const progress = Number(input.progress)
      if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
        throw badRequest('progress must be an integer between 0 and 100.')
      }
      const read = typeof input.read === 'boolean' ? input.read : undefined
      const updated = await upsertAccountReadingProgress(db, ownerAddress, slug, { progress, read })
      // Mirror the progress onto an existing bookmark (never creates one).
      await updateAccountBookmark(db, ownerAddress, slug, {
        progress,
        ...(read !== undefined ? { read } : {}),
      }).catch(() => null)
      // Completion counts once: the first time progress reaches 100%.
      if (progress === 100 && updated?.previousProgress !== 100) {
        await recordEngagementForActor(db, { articleId: article.id, event: 'completion', actorKey: ownerAddress })
      }
      return { articleSlug: slug, progress, synced: true }
    },

    // --- Bookmark collections -------------------------------------------------

    async listBookmarkCollections(ownerAddress) {
      const rows = await listAccountBookmarkCollections(db, ownerAddress)
      return { items: rows.map(toCollection) }
    },

    async createBookmarkCollection(ownerAddress, input) {
      const name = collectionName(input?.name)
      const description = collectionDescription(input?.description)
      let row
      try {
        row = await createAccountBookmarkCollection(db, ownerAddress, {
          name, description,
          shareToken: input?.shared === true ? randomUUID() : null,
        })
      } catch (error) {
        // account_bookmark_collections_owner_name_idx: one name per wallet.
        if (error?.code === '23505') throw conflict('A collection with that name already exists.')
        throw error
      }
      return { collection: toCollection(row) }
    },

    async updateBookmarkCollection(ownerAddress, rawId, input) {
      const id = uuidParam(rawId, 'collection')
      const name = input?.name === undefined ? undefined : collectionName(input.name)
      const description = input?.description === undefined ? undefined : collectionDescription(input.description)
      const shared = typeof input?.shared === 'boolean' ? input.shared : undefined
      let row
      try {
        row = await updateAccountBookmarkCollection(db, ownerAddress, id, { name, description, shared })
      } catch (error) {
        if (error?.code === '23505') throw conflict('A collection with that name already exists.')
        throw error
      }
      if (!row) throw notFound('The requested collection does not exist.')
      const full = (await listAccountBookmarkCollections(db, ownerAddress)).find((item) => item.id === id)
      return { collection: toCollection(full || row) }
    },

    async deleteBookmarkCollection(ownerAddress, rawId) {
      const removed = await deleteAccountBookmarkCollection(db, ownerAddress, uuidParam(rawId, 'collection'))
      if (!removed) throw notFound('The requested collection does not exist.')
      return { deleted: true }
    },

    // Public read-only view of a shared collection (share-token capability).
    async getSharedBookmarkCollection(shareToken) {
      if (typeof shareToken !== 'string' || shareToken.length < 8 || shareToken.length > 100) {
        throw notFound('The requested collection does not exist.')
      }
      const row = await getSharedBookmarkCollection(db, shareToken)
      if (!row) throw notFound('The requested collection does not exist.')
      return {
        name: row.name,
        description: row.description || '',
        sharedAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
        items: row.items.map(toBookmarkItem),
      }
    },

    // --- Topic follows --------------------------------------------------------

    async listTopicFollows(ownerAddress) {
      const rows = await listAccountTopicFollows(db, ownerAddress)
      return {
        items: rows.map((row) => ({
          topicId: row.topicId,
          topicSlug: row.topicSlug,
          topicName: row.topicName,
          followedAt: row.followedAt ? new Date(row.followedAt).toISOString() : null,
        })),
      }
    },

    async followTopic(ownerAddress, rawSlug, following) {
      const slug = articleSlug(rawSlug)
      const topic = await findTopicBySlugOrName(db, slug)
      if (!topic) throw notFound('The requested topic does not exist.')
      if (following) await followAccountTopic(db, ownerAddress, topic.id)
      else await unfollowAccountTopic(db, ownerAddress, topic.id)
      return { topicSlug: topic.slug, following: Boolean(following) }
    },

    async getPreferences(ownerAddress) {
      const row = await getAccountPreferences(db, ownerAddress)
      return {
        theme: row?.theme || 'system',
        notifyArticleUpdates: row?.notifyArticleUpdates !== false,
        notifyReviewActivity: row?.notifyReviewActivity !== false,
        notifyDiscussionReplies: row?.notifyDiscussionReplies !== false,
        notifyFollowedTopics: row?.notifyFollowedTopics !== false,
        notifySourceHealth: row?.notifySourceHealth !== false,
        notifyDigest: row?.notifyDigest !== false,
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
        ['notifySourceHealth', 'notify_source_health'],
        ['notifyDigest', 'notify_digest'],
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
        notifySourceHealth: flags.notify_source_health ?? existing?.notifySourceHealth ?? true,
        notifyDigest: flags.notify_digest ?? existing?.notifyDigest ?? true,
      })
      return {
        theme: row.theme,
        notifyArticleUpdates: row.notifyArticleUpdates !== false,
        notifyReviewActivity: row.notifyReviewActivity !== false,
        notifyDiscussionReplies: row.notifyDiscussionReplies !== false,
        notifyFollowedTopics: row.notifyFollowedTopics !== false,
        notifySourceHealth: row.notifySourceHealth !== false,
        notifyDigest: row.notifyDigest !== false,
      }
    },
  }
}
