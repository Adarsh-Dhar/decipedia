import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById } from '../repositories/revision-repository.mjs'
import { listClaimsForArticle } from '../repositories/claim-repository.mjs'
import { listChecksForArticle } from '../repositories/reference-repository.mjs'
import { listReviewRequestsForArticle, listReviewsForRequests } from '../repositories/review-repository.mjs'
import { listDisputesForArticle } from '../repositories/dispute-repository.mjs'
import { listEmbeddingModels, nearestArticlesToRevision } from '../repositories/embedding-repository.mjs'
import { badRequest, notFound, serviceUnavailable } from '../http.mjs'
import { readingTimeMinutes } from '../http.mjs'

// Experimental, fully local AI assists. No external model is called: every
// feature is deterministic and inspectable — summaries are extractive,
// quality checks are rule-based, duplicates use stored embeddings, and the
// assistant returns the most relevant passages rather than generated text.

const STOP_WORDS = new Set(('a an the and or but of to in on for with by at from as is are was were be been it its this that these those ' +
  'not no nor so if then than too very can could would should may might will shall do does did have has had i you he she we they them his her their our your my me him us ' +
  'what which who whom whose when where why how all any both each few more most other some such only own same into over under again once here there').split(' '))

function terms(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((term) => term.length > 2 && !STOP_WORDS.has(term))
}

function sentences(content) {
  return String(content || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`[\]()!-]/g, ' ')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter((sentence) => sentence.length > 30)
}

function extractiveSummary(content, { maxSentences = 5 } = {}) {
  const all = sentences(content)
  if (!all.length) return ''
  const freq = new Map()
  for (const sentence of all) {
    for (const term of new Set(terms(sentence))) freq.set(term, (freq.get(term) || 0) + 1)
  }
  const scored = all.map((sentence, index) => {
    const unique = new Set(terms(sentence))
    let score = 0
    for (const term of unique) score += freq.get(term) || 0
    score /= Math.sqrt(sentence.length)
    // Mild position bias: openings usually carry the lede.
    score *= 1 + Math.max(0, (all.length - index) / all.length) * 0.15
    return { sentence, score, index }
  }).sort((a, b) => b.score - a.score || a.index - b.index)
  return scored.slice(0, maxSentences).sort((a, b) => a.index - b.index).map((item) => item.sentence).join(' ')
}

function sections(content) {
  const parts = String(content || '').split(/\n(?=#{1,3}\s)/)
  return parts.map((part) => {
    const match = part.match(/^#{1,3}\s+(.+)/)
    return { heading: match ? match[1].trim() : null, body: part }
  }).filter((section) => section.body.trim().length > 0)
}

export function createAiService(db) {
  async function articleContext(slug) {
    const article = await getArticleBySlug(db, slug)
    if (!article) throw notFound('The requested article does not exist.')
    const revision = await getRevisionById(db, article.id, article.revisionId)
    return { article, revision }
  }

  return {
    // Extractive summary (TL;DR) of the current revision.
    async summarize(slug) {
      const { article, revision } = await articleContext(slug)
      const content = revision?.content || article.content || ''
      const summary = extractiveSummary(content)
      const lead = sentences(content)[0] || ''
      return {
        articleSlug: article.slug,
        mode: 'extractive',
        summary: summary || article.summary || lead,
        lead: lead || null,
        readingTime: readingTimeMinutes(content),
        disclaimer: 'Automatically extracted key sentences; not a generated summary.',
      }
    },

    // Rule-based quality report.
    async qualityCheck(slug) {
      const { article, revision } = await articleContext(slug)
      const content = revision?.content || article.content || ''
      const referenceUrls = revision?.referenceUrls || article.referenceUrls || []
      const words = content.trim().split(/\s+/).filter(Boolean).length
      const allSections = sections(content)
      const issues = []
      const suggestions = []

      if (words < 300) issues.push({ code: 'stub-length', severity: 'high', message: `Article is short (${words} words). Aim for at least 800 words for a useful overview.` })
      else if (words < 800) issues.push({ code: 'thin-content', severity: 'medium', message: `Article could be expanded (${words} words).` })
      if (!allSections.some((section) => section.heading)) issues.push({ code: 'no-headings', severity: 'medium', message: 'No section headings — structure the article with Markdown headings.' })
      if (referenceUrls.length === 0) issues.push({ code: 'no-references', severity: 'high', message: 'No references listed. Add sources to support factual claims.' })
      else if (referenceUrls.length < 3) suggestions.push({ code: 'few-references', message: `Only ${referenceUrls.length} reference${referenceUrls.length === 1 ? '' : 's'} — consider adding more primary or academic sources.` })
      const claims = await listClaimsForArticle(db, article.id)
      if (!claims.length && words > 300) suggestions.push({ code: 'no-claim-map', message: 'No claim-to-source mappings recorded. Map key claims to references for verifiability.' })
      const longParagraphs = content.split(/\n\s*\n/).filter((block) => block.split(/\s+/).length > 180).length
      if (longParagraphs > 0) suggestions.push({ code: 'long-paragraphs', message: `${longParagraphs} paragraph${longParagraphs === 1 ? '' : 's'} exceed 180 words; consider splitting for readability.` })
      if (!article.summary || article.summary.length < 40) issues.push({ code: 'weak-summary', severity: 'medium', message: 'Summary is missing or too short to orient readers.' })
      const checks = await listChecksForArticle(db, article.id, { revisionId: article.revisionId })
      const broken = checks.filter((check) => !['reachable', 'redirected'].includes(check.status))
      if (broken.length > 0) issues.push({ code: 'broken-sources', severity: 'high', message: `${broken.length} reference URL${broken.length === 1 ? '' : 's'} failed health checks.` })

      const score = Math.max(0, 100 - issues.filter((i) => i.severity === 'high').length * 25 - issues.filter((i) => i.severity === 'medium').length * 10 - suggestions.length * 3)
      return {
        articleSlug: article.slug,
        mode: 'rule-based',
        score,
        grade: score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F',
        stats: { words, sections: allSections.length, references: referenceUrls.length, claims: claims.length },
        issues,
        suggestions,
        disclaimer: 'Deterministic rule-based checks; not a substitute for human editorial review.',
      }
    },

    // Heuristic claim detection: declarative sentences that look factual,
    // minus sentences already covered by recorded claims.
    async detectClaims(slug) {
      const { article, revision } = await articleContext(slug)
      const content = revision?.content || article.content || ''
      const referenceUrls = revision?.referenceUrls || article.referenceUrls || []
      const recorded = await listClaimsForArticle(db, article.id)
      const recordedTexts = new Set(recorded.map((claim) => claim.claimText.toLowerCase()))

      const candidates = sentences(content)
        .map((sentence, index) => ({ sentence, index }))
        .filter(({ sentence }) => {
          const lower = sentence.toLowerCase()
          if (recordedTexts.has(lower)) return false
          if (/^(in this article|as mentioned|see also|references?:)/i.test(sentence)) return false
          const hasNumber = /\d/.test(sentence)
          const hasProperNoun = /\b[A-Z][a-z]+\s+[A-Z]/.test(sentence) || /\([A-Z][a-z]+,?\s*\d{4}\)/.test(sentence)
          const declarative = /\b(is|are|was|were|has|have|had|caused|led|resulted|according to)\b/i.test(sentence)
          return (hasNumber || hasProperNoun) && declarative && sentence.length < 400
        })
        .slice(0, 25)

      // Suggest the most topically-related reference by term overlap with
      // reference check metadata when available; otherwise leave unassigned.
      return {
        articleSlug: article.slug,
        mode: 'heuristic',
        referenceCount: referenceUrls.length,
        recordedClaims: recorded.length,
        items: candidates.map(({ sentence, index }) => ({
          text: sentence,
          sentenceIndex: index,
          needsSource: true,
        })),
        disclaimer: 'Heuristic detection of factual-looking sentences; review before publishing claim mappings.',
      }
    },

    // Semantic duplicate detection over stored embeddings.
    async findDuplicates(slug, { limit = 5 } = {}) {
      const { article, revision } = await articleContext(slug)
      const models = await listEmbeddingModels(db)
      if (!models.length) {
        return {
          articleSlug: article.slug,
          mode: 'embeddings',
          available: false,
          items: [],
          message: 'No article embeddings are indexed yet; run the embedding worker to enable duplicate detection.',
        }
      }
      const hits = await nearestArticlesToRevision(db, {
        revisionId: article.revisionId,
        model: models[0],
        limit: limit + 1,
        minSimilarity: 0.75,
      })
      const items = hits
        .filter((hit) => hit.article.slug !== article.slug)
        .slice(0, limit)
        .map((hit) => ({
          articleSlug: hit.article.slug,
          title: hit.article.title,
          summary: hit.article.summary,
          similarity: Math.round(hit.similarity * 1000) / 1000,
          updatedAt: hit.article.updatedAt,
        }))
      return {
        articleSlug: article.slug,
        mode: 'embeddings',
        available: true,
        model: models[0],
        threshold: 0.75,
        items,
        disclaimer: 'Embedding similarity flags possible overlap; it does not prove duplication.',
      }
    },

    // Knowledge gaps: published articles lacking references, claims, reviews
    // or substantial length.
    async knowledgeGaps({ limit = 50 } = {}) {
      const bounded = Math.min(Math.max(Number(limit) || 50, 1), 200)
      const rows = await db.query(
        `select a.slug, r.title, r.summary, r.content, r.reference_urls as "referenceUrls",
                r.revision_number as "revisionNumber", a.updated_at as "updatedAt",
                (select count(*)::int from content.article_claims cl where cl.article_id = a.id) as claims,
                (select count(*)::int from content.article_reviews rv
                   join content.article_review_requests rr on rr.id = rv.request_id
                  where rr.article_id = a.id) as reviews
           from content.articles a
           join content.article_revisions r on r.id = a.current_revision_id
          where a.status = 'published'
          order by a.updated_at desc
          limit 500`,
      )
      const gaps = []
      for (const row of rows.rows) {
        const words = String(row.content || '').trim().split(/\s+/).filter(Boolean).length
        const missing = []
        if ((row.referenceUrls || []).length === 0) missing.push('references')
        if (row.claims === 0) missing.push('claim-mapping')
        if (row.reviews === 0) missing.push('review')
        if (words < 800) missing.push('depth')
        if (missing.length >= 2) {
          gaps.push({
            articleSlug: row.slug,
            title: row.title,
            summary: row.summary,
            words,
            references: (row.referenceUrls || []).length,
            claims: row.claims,
            reviews: row.reviews,
            missing,
            score: missing.length * 10 + (words < 400 ? 20 : 0),
            updatedAt: row.updatedAt,
          })
        }
      }
      gaps.sort((a, b) => b.score - a.score)
      return { mode: 'heuristic', items: gaps.slice(0, bounded), assessed: rows.rows.length }
    },

    // Citation assistant: given article text (or a draft id handled by the
    // me-route), find sentences without citations and suggest relevant
    // references harvested from reference-check metadata and related articles.
    async citationSuggestions(slug, { text, limit = 10 } = {}) {
      const { article, revision } = slug ? await articleContext(slug) : { article: null, revision: null }
      const body = String(text || revision?.content || article?.content || '')
      if (!body.trim()) throw badRequest('text is required when no article slug is given.')
      const referenceUrls = revision?.referenceUrls || article?.referenceUrls || []

      const checks = article ? await listChecksForArticle(db, article.id) : []
      const knownSources = checks
        .filter((check) => check.title || check.publisher)
        .map((check) => ({ url: check.finalUrl || check.url, title: check.title || null, publisher: check.publisher || null }))

      const sentencesList = sentences(body)
      const uncited = sentencesList
        .map((sentence, index) => ({ sentence, index }))
        .filter(({ sentence }) => /\d|[A-Z][a-z]+ [A-Z]/.test(sentence) && !/https?:\/\//.test(sentence))
        .slice(0, limit)

      // Harvest candidate sources from other articles' checked references by
      // lexical overlap with the draft's top terms.
      const draftTerms = [...new Set(terms(body))].slice(0, 12)
      const candidates = []
      if (draftTerms.length) {
        const topTerms = draftTerms.slice(0, 5)
        const placeholders = topTerms.map((_, i) => `$${i + 1}`).join(', ')
        const rows = await db.query(
          `select rc.url, rc.title, rc.publisher, rv.title as "articleTitle", a.slug as "articleSlug"
             from content.reference_checks rc
             join content.article_revisions rv on rv.id = rc.revision_id
             join content.articles a on a.id = rv.article_id
            where a.status = 'published'
              and (rc.title ilike any(array[${placeholders}]) or rc.url ilike any(array[${placeholders}]))
            limit 20`,
          topTerms.map((term) => `%${term}%`),
        ).catch(() => ({ rows: [] }))
        for (const row of rows.rows) {
          candidates.push({
            url: row.url, title: row.title, publisher: row.publisher,
            suggestedFor: row.articleTitle, articleSlug: row.articleSlug,
          })
        }
      }

      return {
        articleSlug: article?.slug || null,
        mode: 'heuristic',
        existingReferences: referenceUrls.map((url, index) => ({ index, url })),
        uncitedSentences: uncited.map(({ sentence, index }) => ({ text: sentence, sentenceIndex: index })),
        knownSources,
        suggestedSources: candidates.slice(0, limit),
        disclaimer: 'Suggestions are lexical matches against indexed source metadata; always verify before citing.',
      }
    },

    // Extractive assistant: answers with the most relevant passages instead
    // of generating text.
    async assistant(slug, { question } = {}) {
      const { article, revision } = await articleContext(slug)
      const query = String(question || '').trim()
      if (query.length < 3 || query.length > 500) throw badRequest('question must be 3-500 characters.')
      const content = revision?.content || article.content || ''
      const queryTerms = new Set(terms(query))
      const passages = sections(content).flatMap((section) =>
        sentences(section.body).map((sentence) => ({ sentence, heading: section.heading })),
      )
      const scored = passages
        .map((passage) => {
          const passageTerms = new Set(terms(`${passage.heading || ''} ${passage.sentence}`))
          let overlap = 0
          for (const term of queryTerms) if (passageTerms.has(term)) overlap += 1
          return { ...passage, score: overlap / Math.max(1, queryTerms.size) }
        })
        .filter((passage) => passage.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
      return {
        articleSlug: article.slug,
        mode: 'extractive',
        question: query,
        answer: scored.length
          ? scored.map((passage) => passage.sentence).join(' ')
          : 'No passage in this article closely matches the question. Try rephrasing or browsing the revision history.',
        passages: scored.map((passage) => ({ heading: passage.heading, text: passage.sentence, relevance: Math.round(passage.score * 100) / 100 })),
        disclaimer: 'Extractive answers quote the article verbatim; this is not a generated response.',
      }
    },
  }
}
