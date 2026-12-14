import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import {
  deletePathItem,
  deletePathProgress,
  getLearningPathById,
  getLearningPathBySlug,
  getPathItem,
  insertLearningPath,
  insertPathItem,
  listLearningPaths,
  listLearningPathsByAuthor,
  listPathItems,
  listPathProgress,
  nextPathItemPosition,
  reorderPathItems,
  updateLearningPath,
  upsertPathProgress,
} from '../repositories/learning-path-repository.mjs'

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PATH_STATUSES = new Set(['draft', 'published', 'archived'])

function requireContributor(contributor) {
  if (!contributor) throw badRequest('Link a contributor profile before managing learning paths.')
  return contributor
}

function cleanSlug(value) {
  const slug = String(value || '').trim().toLowerCase()
  if (!slug || slug.length > 120 || !SLUG_PATTERN.test(slug)) {
    throw badRequest('slug must be lowercase letters, numbers and hyphens (max 120 characters).')
  }
  return slug
}

function slugify(title) {
  return String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'learning-path'
}

function cleanTitle(value) {
  const title = String(value || '').trim()
  if (!title || title.length > 160) throw badRequest('title must be 1-160 characters.')
  return title
}

function cleanDescription(value) {
  const description = String(value || '').trim()
  if (description.length > 1000) throw badRequest('description must be 1000 characters or fewer.')
  return description
}

function cleanNote(value) {
  const note = String(value || '').trim()
  if (note.length > 500) throw badRequest('note must be 500 characters or fewer.')
  return note
}

function toContributorRef(username, name) {
  return username ? { username, name: name || username } : null
}

function toPath(row, items = undefined, progress = undefined) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    author: toContributorRef(row.authorUsername, row.authorName),
    authorId: row.authorId ?? null,
    status: row.status,
    publishedAt: iso(row.publishedAt),
    itemCount: row.itemCount ?? (items ? items.length : undefined),
    items,
    progress,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

function toItem(row) {
  return {
    position: row.position,
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    title: row.title,
    summary: row.summary,
    tags: row.tags || [],
    note: row.note || '',
  }
}

async function resolvePath(db, slugOrId) {
  const raw = String(slugOrId || '').trim()
  if (!raw) throw notFound('The requested learning path does not exist.')
  const path = UUID_PATTERN.test(raw) ? await getLearningPathById(db, raw) : await getLearningPathBySlug(db, cleanSlug(raw))
  if (!path) throw notFound('The requested learning path does not exist.')
  return path
}

async function requireAuthor(db, path, contributorId) {
  if (!contributorId) throw forbidden('Link a contributor profile to manage this learning path.')
  if (path.authorId !== contributorId) throw forbidden('Only the path author can manage this learning path.')
}

export function createLearningPathService(db) {
  async function pathWithItems(path, { ownerAddress } = {}) {
    const items = (await listPathItems(db, path.id)).map(toItem)
    let progress
    if (ownerAddress) {
      const rows = await listPathProgress(db, ownerAddress, path.id)
      const completed = new Set(rows.map((row) => row.articleId))
      progress = {
        completed: rows.length,
        total: items.length,
        items: items.map((item) => ({ articleId: item.articleId, completed: completed.has(item.articleId) })),
      }
    }
    return toPath(path, items, progress)
  }

  return {
    async list({ cursor: rawCursor, limit = 20 } = {}) {
      const cursor = decodeCursor(rawCursor, 'learning-paths')
      const rows = await listLearningPaths(db, { status: 'published', cursor, limit })
      const items = rows.slice(0, limit)
      const last = items[items.length - 1]
      return {
        items: items.map((row) => toPath(row)),
        nextCursor: rows.length > limit && last
          ? encodeCursor({ k: 'learning-paths', publishedAt: last.publishedAt || last.createdAt, id: last.id })
          : null,
      }
    },

    async getBySlug(slug, { ownerAddress } = {}) {
      const path = await resolvePath(db, slug)
      if (path.status !== 'published') {
        // Drafts/archived paths are visible to their author only.
        if (!ownerAddress) throw notFound('The requested learning path does not exist.')
        const contributor = await getContributorByOwnerAddress(db, ownerAddress)
        if (!contributor || contributor.id !== path.authorId) throw notFound('The requested learning path does not exist.')
      }
      return { path: await pathWithItems(path, { ownerAddress }) }
    },

    async mine(ownerAddress) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const rows = await listLearningPathsByAuthor(db, contributor.id)
      const items = []
      for (const row of rows) items.push(await pathWithItems(row, { ownerAddress }))
      return { items }
    },

    async create(ownerAddress, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const title = cleanTitle(input.title)
      const slug = cleanSlug(input.slug || slugify(title))
      const description = cleanDescription(input.description)
      const existing = await getLearningPathBySlug(db, slug)
      if (existing) throw conflict('A learning path with this slug already exists.')
      const inserted = await insertLearningPath(db, {
        slug, title, description, authorId: contributor.id, status: 'draft',
      })
      const path = await getLearningPathById(db, inserted.id)
      return { path: toPath(path) }
    },

    async update(ownerAddress, slugOrId, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const path = await resolvePath(db, slugOrId)
      await requireAuthor(db, path, contributor.id)
      const title = input.title === undefined ? undefined : cleanTitle(input.title)
      const description = input.description === undefined ? undefined : cleanDescription(input.description)
      let status
      if (input.status !== undefined) {
        if (!PATH_STATUSES.has(input.status)) throw badRequest('status must be draft, published or archived.')
        status = input.status
      }
      await updateLearningPath(db, path.id, { title, description, status })
      return { path: await pathWithItems(await getLearningPathById(db, path.id), { ownerAddress }) }
    },

    async addItem(ownerAddress, slugOrId, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const path = await resolvePath(db, slugOrId)
      await requireAuthor(db, path, contributor.id)
      const articleSlug = String(input.articleSlug || '').trim()
      if (!articleSlug) throw badRequest('articleSlug is required.')
      const article = await getArticleBySlug(db, articleSlug)
      if (!article) throw notFound('The requested article does not exist.')
      const note = cleanNote(input.note)
      const position = Number.isInteger(input.position) && input.position >= 1
        ? input.position
        : await nextPathItemPosition(db, path.id)
      const existing = await getPathItem(db, path.id, article.id)
      await insertPathItem(db, { pathId: path.id, articleId: article.id, position, note })
      await updateLearningPath(db, path.id, {})
      return { path: await pathWithItems(await getLearningPathById(db, path.id), { ownerAddress }), added: !existing }
    },

    async removeItem(ownerAddress, slugOrId, articleSlug) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const path = await resolvePath(db, slugOrId)
      await requireAuthor(db, path, contributor.id)
      const article = await getArticleBySlug(db, String(articleSlug || '').trim())
      if (!article) throw notFound('The requested article does not exist.')
      const removed = await deletePathItem(db, path.id, article.id)
      if (!removed) throw notFound('That article is not part of this learning path.')
      await updateLearningPath(db, path.id, {})
      return { path: await pathWithItems(await getLearningPathById(db, path.id), { ownerAddress }) }
    },

    async reorder(ownerAddress, slugOrId, input = {}) {
      const contributor = requireContributor(await getContributorByOwnerAddress(db, ownerAddress))
      const path = await resolvePath(db, slugOrId)
      await requireAuthor(db, path, contributor.id)
      const articleSlugs = input.articleSlugs
      if (!Array.isArray(articleSlugs) || articleSlugs.length === 0 || articleSlugs.length > 200) {
        throw badRequest('articleSlugs must be a non-empty array of at most 200 slugs.')
      }
      if (new Set(articleSlugs.map((slug) => String(slug))).size !== articleSlugs.length) {
        throw badRequest('articleSlugs must not contain duplicates.')
      }
      const items = await listPathItems(db, path.id)
      const bySlug = new Map(items.map((item) => [item.articleSlug, item.articleId]))
      const orderedIds = []
      for (const slug of articleSlugs) {
        const id = bySlug.get(String(slug))
        if (!id) throw badRequest(`Article "${slug}" is not part of this learning path.`)
        orderedIds.push(id)
      }
      if (orderedIds.length !== items.length) {
        throw badRequest('articleSlugs must include every article in the path exactly once.')
      }
      const run = typeof db.withTransaction === 'function' ? db.withTransaction.bind(db) : async (callback) => callback(db)
      await run((client) => reorderPathItems(client, path.id, orderedIds))
      await updateLearningPath(db, path.id, {})
      return { path: await pathWithItems(await getLearningPathById(db, path.id), { ownerAddress }) }
    },

    async markComplete(ownerAddress, slugOrId, articleSlug, { completed = true } = {}) {
      const path = await resolvePath(db, slugOrId)
      if (path.status !== 'published') throw notFound('The requested learning path does not exist.')
      const article = await getArticleBySlug(db, String(articleSlug || '').trim())
      if (!article) throw notFound('The requested article does not exist.')
      const item = await getPathItem(db, path.id, article.id)
      if (!item) throw badRequest('That article is not part of this learning path.')
      if (completed) {
        await upsertPathProgress(db, { ownerAddress, pathId: path.id, articleId: article.id })
      } else {
        await deletePathProgress(db, ownerAddress, path.id, article.id)
      }
      return { path: await pathWithItems(path, { ownerAddress }) }
    },
  }
}
