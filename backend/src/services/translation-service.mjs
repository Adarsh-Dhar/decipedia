import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById } from '../repositories/revision-repository.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import {
  deleteTranslation,
  findTranslation,
  getArticleLanguage,
  insertTranslation,
  listTranslationsForArticle,
  listTranslationsPointingTo,
  setArticleLanguage,
} from '../repositories/translation-repository.mjs'
import { getContributorByOwnerAddress, normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const LANGUAGE_PATTERN = /^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})?$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cleanLanguage(value) {
  const language = String(value || '').trim().toLowerCase()
  if (!LANGUAGE_PATTERN.test(language) || language.length > 12) {
    throw badRequest('language must be a BCP-47-style tag like "en" or "pt-br" (max 12 characters).')
  }
  return language
}

function isModerator(ownerAddress) {
  const wallet = normalizeWalletAddress(ownerAddress)
  const moderators = new Set((process.env.REVIEW_MODERATOR_ADDRESSES || '').split(',').map((v) => normalizeWalletAddress(v)).filter(Boolean))
  return moderators.has(wallet)
}

function toTranslation(row, direction, { outdated = false, sourceCurrentRevisionId = null } = {}) {
  return {
    direction, // 'translation' = this article's translation; 'source' = article that translates this one
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    title: row.title,
    summary: row.summary,
    language: row.language,
    basedOnRevisionId: row.basedOnRevisionId || null,
    outdated,
    sourceCurrentRevisionId,
    createdBy: row.createdByUsername ? { username: row.createdByUsername, name: row.createdByName } : null,
    createdAt: iso(row.createdAt),
  }
}

export function createTranslationService(db) {
  async function resolveArticle(slug) {
    const article = await getArticleBySlug(db, slug)
    if (!article) throw notFound('The requested article does not exist.')
    return article
  }

  async function resolveTarget(slug) {
    const article = await getArticleBySlug(db, String(slug || '').trim())
    if (!article) throw notFound('The target article does not exist.')
    return article
  }

  // Language tags, translation links and unlinking all mutate article
  // metadata, so they require permission to modify the article: the
  // publisher wallet owner, an editorial moderator, or the author of the
  // article's current revision.
  async function assertCanManageArticle(ownerAddress, article) {
    const publisherWallet = await getArticlePublisherWallet(db, article.slug, article.id)
    const callerWallet = normalizeWalletAddress(ownerAddress)
    if (callerWallet && callerWallet === normalizeWalletAddress(publisherWallet)) return
    if (isModerator(ownerAddress)) return
    const contributor = await getContributorByOwnerAddress(db, ownerAddress)
    if (contributor && article.revisionId) {
      const revision = await getRevisionById(db, article.id, article.revisionId)
      if (revision?.authorId === contributor.id) return
    }
    throw forbidden('Only the article owner, an editor or a moderator can change translations and language.')
  }

  return {
    // Public: translations of this article plus articles that translate it.
    // Each entry reports whether the source article has moved past the
    // revision the link was based on (outdated translation detection).
    async listForArticle(slug) {
      const article = await resolveArticle(slug)
      const [language, translations, sources] = await Promise.all([
        getArticleLanguage(db, article.id),
        listTranslationsForArticle(db, article.id),
        listTranslationsPointingTo(db, article.id),
      ])
      return {
        articleSlug: article.slug,
        language: language || 'en',
        currentRevisionId: article.revisionId,
        translations: translations.map((row) => toTranslation(row, 'translation', {
          // For rows where this article is the source, outdated means this
          // article's current revision differs from the linked baseline.
          outdated: Boolean(row.basedOnRevisionId && article.revisionId && row.basedOnRevisionId !== article.revisionId),
          sourceCurrentRevisionId: article.revisionId,
        })),
        translatedBy: sources.map((row) => toTranslation(row, 'source', {
          outdated: Boolean(row.basedOnRevisionId && row.sourceCurrentRevisionId && row.basedOnRevisionId !== row.sourceCurrentRevisionId),
          sourceCurrentRevisionId: row.sourceCurrentRevisionId || null,
        })),
      }
    },

    // Authenticated: set the article's language tag. Requires permission to
    // modify the article (owner, editor or moderator).
    async setLanguage(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      await assertCanManageArticle(ownerAddress, article)
      const language = cleanLanguage(input.language)
      await setArticleLanguage(db, article.id, language)
      return { articleSlug: article.slug, language }
    },

    // Authenticated: link two articles as translations of each other. The
    // caller must be able to modify the article named by `slug` (recorded
    // as the source side of the link); the link snapshots that article's
    // current revision so later source edits flag the translation outdated.
    async link(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      const target = await resolveTarget(input.translationSlug || input.targetSlug)
      if (target.id === article.id) throw badRequest('An article cannot be its own translation.')
      await assertCanManageArticle(ownerAddress, article)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before linking translations.')
      const existing = await findTranslation(db, { articleId: article.id, translationArticleId: target.id })
      if (existing) throw conflict('These articles are already linked as translations.')
      const language = cleanLanguage(input.language || (await getArticleLanguage(db, target.id)) || 'en')
      const inserted = await insertTranslation(db, {
        articleId: article.id,
        translationArticleId: target.id,
        language,
        createdById: contributor.id,
        basedOnRevisionId: article.revisionId || null,
      })
      if (!inserted) throw conflict('These articles are already linked as translations.')
      return {
        articleSlug: article.slug,
        translationSlug: target.slug,
        language,
        linked: true,
      }
    },

    // Authenticated: remove a translation link (either direction). Requires
    // permission to modify the article named by `slug`.
    async unlink(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      await assertCanManageArticle(ownerAddress, article)
      const target = await resolveTarget(input.translationSlug || input.targetSlug)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before unlinking translations.')
      // Try both directions; the link is symmetric for readers.
      let removed = await deleteTranslation(db, { articleId: article.id, translationArticleId: target.id })
      if (!removed) {
        removed = await deleteTranslation(db, { articleId: target.id, translationArticleId: article.id })
      }
      if (!removed) throw notFound('These articles are not linked as translations.')
      return { articleSlug: article.slug, translationSlug: target.slug, linked: false }
    },
  }
}
