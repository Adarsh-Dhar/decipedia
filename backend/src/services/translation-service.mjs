import { getArticleBySlug } from '../repositories/article-repository.mjs'
import {
  deleteTranslation,
  findTranslation,
  getArticleLanguage,
  insertTranslation,
  listTranslationsForArticle,
  listTranslationsPointingTo,
  setArticleLanguage,
} from '../repositories/translation-repository.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import { badRequest, conflict, notFound } from '../http.mjs'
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

function toTranslation(row, direction) {
  return {
    direction, // 'translation' = this article's translation; 'source' = article that translates this one
    articleId: row.articleId,
    articleSlug: row.articleSlug,
    title: row.title,
    summary: row.summary,
    language: row.language,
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

  return {
    // Public: translations of this article plus articles that translate it.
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
        translations: translations.map((row) => toTranslation(row, 'translation')),
        translatedBy: sources.map((row) => toTranslation(row, 'source')),
      }
    },

    // Authenticated: set the article's language tag (author of current
    // revision or any contributor profile — language is article metadata).
    async setLanguage(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress)
      if (!contributor) throw badRequest('Link a contributor profile before setting the language.')
      const language = cleanLanguage(input.language)
      await setArticleLanguage(db, article.id, language)
      return { articleSlug: article.slug, language }
    },

    // Authenticated: link two articles as translations of each other.
    async link(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
      const target = await resolveTarget(input.translationSlug || input.targetSlug)
      if (target.id === article.id) throw badRequest('An article cannot be its own translation.')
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
      })
      if (!inserted) throw conflict('These articles are already linked as translations.')
      return {
        articleSlug: article.slug,
        translationSlug: target.slug,
        language,
        linked: true,
      }
    },

    // Authenticated: remove a translation link (either direction).
    async unlink(ownerAddress, slug, input = {}) {
      const article = await resolveArticle(slug)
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
