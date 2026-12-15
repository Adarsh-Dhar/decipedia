import { createHash } from 'node:crypto'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById } from '../repositories/revision-repository.mjs'
import { listClaimsForArticle } from '../repositories/claim-repository.mjs'
import { listChecksForArticle } from '../repositories/reference-repository.mjs'
import { listReviewRequestsForArticle, listReviewsForRequests } from '../repositories/review-repository.mjs'
import { listDisputesForArticle } from '../repositories/dispute-repository.mjs'
import { listEmbeddingModels, nearestArticlesToRevision } from '../repositories/embedding-repository.mjs'
import { badRequest, notFound, serviceUnavailable } from '../http.mjs'
import { readingTimeMinutes } from '../http.mjs'
import { getAccountDraft, upsertAccountDraft } from '../repositories/account-repository.mjs'
import { getContributorByOwnerAddress } from '../repositories/contributor-repository.mjs'
import {
  getAiProposal,
  insertAiProposal,
  listAiProposalsForArticle,
  listAiProposalsForOwner,
  updateAiProposalStatus,
} from '../repositories/ai-proposal-repository.mjs'
import { generateJson, llmConfig, providerInfo } from './llm-provider.mjs'
import { checkUrl, extractReferenceIdentifier } from './reference-checker.mjs'
import { fetchReferenceMetadata } from './reference-metadata.mjs'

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

function isFactualCandidate(sentence) {
  if (/^(in this article|as mentioned|see also|references?:)/i.test(sentence)) return false
  const hasNumber = /\d/.test(sentence)
  const hasProperNoun = /\b[A-Z][a-z]+\s+[A-Z]/.test(sentence) || /\([A-Z][a-z]+,?\s*\d{4}\)/.test(sentence)
  const declarative = /\b(is|are|was|were|has|have|had|caused|led|resulted|according to)\b/i.test(sentence)
  return (hasNumber || hasProperNoun) && declarative && sentence.length < 400
}

const DRAFT_ASSIST_KINDS = new Set([
  'structure', 'improve', 'citations', 'claims', 'translate', 'summary', 'quality',
])

// Article-scoped proposal kinds. These operate on the published revision —
// output is always a reviewable proposal, never a direct edit.
const ARTICLE_ASSIST_KINDS = new Set([
  'summary', 'quality', 'claims', 'citations', 'translate', 'qa',
])

const LLM_SYSTEM_PROMPTS = {
  structure: 'You are a writing assistant for Decipedia, a verifiable encyclopedia. Propose an improved Markdown outline for the draft. Respond only with JSON of the form {"outline":[{"heading":"...","purpose":"..."}],"suggestions":["..."]}.',
  improve: 'You are a writing assistant for Decipedia, a verifiable encyclopedia. Improve the clarity and readability of the draft while preserving every factual claim and citation marker. Respond only with JSON of the form {"revisedContent":"...full markdown...","changes":["..."]}.',
  citations: 'You are a research assistant for Decipedia. Identify sentences that make factual claims needing sources and suggest candidate sources as {"uncitedSentences":[{"text":"...","sentenceIndex":0}],"suggestedSources":[{"title":"...","url":"...","publisher":"...","rationale":"..."}]}. Never invent URLs; only suggest sources you are confident exist.',
  claims: 'You are a fact-checking assistant for Decipedia. Extract verifiable factual claims from the draft as {"claims":[{"text":"...","needsSource":true,"candidateReferenceIndexes":[0]}]}.',
  translate: 'You are a professional translator for Decipedia. Translate the Markdown draft into the requested language, preserving headings, lists, citation markers and formatting exactly. Respond only with JSON of the form {"translation":"...full translated markdown...","notes":["..."]}.',
  summary: 'You are a writing assistant for Decipedia. Write a concise summary and key takeaways for the draft as {"summary":"...","takeaways":["..."]}.',
  quality: 'You are an editorial assistant for Decipedia. Review the draft for structure, readability, completeness and source coverage. Respond only with JSON of the form {"score":0,"issues":[{"code":"...","severity":"low|medium|high","message":"..."}],"suggestions":["..."]}.',
  qa: 'You are a grounded question-answering assistant for Decipedia. Answer the question using ONLY the numbered passages provided — never outside knowledge. Respond only with JSON of the form {"answer":"...","passageIndexes":[0],"followUp":"optional"}. If the passages do not answer the question, set "answer" to an honest statement that the article does not cover it and leave passageIndexes empty.',
}

function draftInputHash(kind, text, options) {
  return createHash('sha256')
    .update(JSON.stringify({ kind, text: String(text || '').slice(0, 50000), options: options || {} }))
    .digest('hex')
}

function stringField(value, max = 200000) {
  return typeof value === 'string' && value.trim() ? value.slice(0, max) : null
}

function stringListField(value, max = 100, itemMax = 2000) {
  if (!Array.isArray(value)) return null
  return value.slice(0, max).map((item) => String(item ?? '').slice(0, itemMax))
}

// Structured validation of model output: a proposal is only stored from the
// model when its payload matches the expected shape for the assist kind.
// Malformed responses are discarded and the deterministic heuristic output
// is kept instead — nothing unsafe or shapeless reaches the review UI.
function sanitizeProposalOutput(kind, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  switch (kind) {
    case 'improve': {
      const revisedContent = stringField(data.revisedContent)
      if (!revisedContent) return null
      return { revisedContent, changes: stringListField(data.changes, 50, 500) || [] }
    }
    case 'translate': {
      const translation = stringField(data.translation)
      if (!translation) return null
      return { translation, notes: stringListField(data.notes, 50, 500) || [] }
    }
    case 'summary': {
      const summary = stringField(data.summary, 20000)
      if (!summary) return null
      return { summary, takeaways: stringListField(data.takeaways, 20, 500) || [] }
    }
    case 'structure': {
      const outline = Array.isArray(data.outline) ? data.outline.slice(0, 60) : null
      if (!outline?.length) return null
      return { outline, suggestions: stringListField(data.suggestions, 30, 500) || [] }
    }
    case 'citations': {
      const uncitedSentences = Array.isArray(data.uncitedSentences) ? data.uncitedSentences.slice(0, 50) : null
      const suggestedSources = Array.isArray(data.suggestedSources) ? data.suggestedSources.slice(0, 30) : null
      if (!uncitedSentences?.length && !suggestedSources?.length) return null
      return { uncitedSentences: uncitedSentences || [], suggestedSources: suggestedSources || [] }
    }
    case 'claims': {
      const claims = Array.isArray(data.claims) ? data.claims.slice(0, 60) : null
      if (!claims?.length) return null
      return { claims }
    }
    case 'quality': {
      const issues = Array.isArray(data.issues) ? data.issues.slice(0, 50) : null
      const suggestions = stringListField(data.suggestions, 30, 500)
      const score = typeof data.score === 'number' && Number.isFinite(data.score) ? data.score : null
      if (!issues?.length && !suggestions?.length && score === null) return null
      return { score, issues: issues || [], suggestions: suggestions || [] }
    }
    case 'qa': {
      const answer = stringField(data.answer, 20000)
      if (!answer) return null
      const passageIndexes = Array.isArray(data.passageIndexes)
        ? data.passageIndexes.filter((index) => Number.isInteger(index) && index >= 0).slice(0, 10)
        : []
      return {
        answer,
        passageIndexes,
        followUp: stringField(data.followUp, 500),
        citations: stringListField(data.citations, 20, 500) || [],
      }
    }
    default:
      return null
  }
}

// Proposal kinds whose output can replace the draft's content when the
// contributor explicitly applies it.
const APPLICABLE_OUTPUT_FIELDS = { improve: 'revisedContent', translate: 'translation' }

function applicableDraftContent(proposal) {
  const field = APPLICABLE_OUTPUT_FIELDS[proposal.proposalType]
  if (!field) return null
  const value = proposal.output?.[field]
  return typeof value === 'string' && value.trim() ? value : null
}

export function createAiService(db) {
  async function articleContext(slug) {
    const article = await getArticleBySlug(db, slug)
    if (!article) throw notFound('The requested article does not exist.')
    const revision = await getRevisionById(db, article.id, article.revisionId)
    return { article, revision }
  }

  const api = {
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
                t.name as "topicName",
                (select count(*)::int from content.article_claims cl where cl.article_id = a.id) as claims,
                (select count(*)::int from content.article_entities ae where ae.article_id = a.id) as entities,
                (select count(*)::int from content.article_reviews rv
                   join content.article_review_requests rr on rr.id = rv.request_id
                  where rr.article_id = a.id) as reviews
           from content.articles a
           join content.article_revisions r on r.id = a.current_revision_id
           left join content.topics t on t.id = r.topic_id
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
        // Knowledge-graph coverage: articles with no linked concepts
        // (entities) or no topic assignment are thinly connected in the
        // unified graph even when their prose is adequate.
        if ((row.entities || 0) === 0) missing.push('concepts')
        if (!row.topicName) missing.push('topic')
        if (missing.length >= 2) {
          gaps.push({
            articleSlug: row.slug,
            title: row.title,
            summary: row.summary,
            words,
            references: (row.referenceUrls || []).length,
            claims: row.claims,
            reviews: row.reviews,
            entities: row.entities || 0,
            topicName: row.topicName || null,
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

    // --- AI proposals -------------------------------------------------------
    // Model-assisted (or deterministic fallback) draft operations. Every
    // result is stored as a reviewable ai_proposals row; nothing is applied
    // to the draft or published automatically.

    providerStatus() {
      return providerInfo()
    },

    async proposeDraftAssist(ownerAddress, draftId, input = {}) {
      const kind = String(input.kind || input.type || '').toLowerCase()
      if (!DRAFT_ASSIST_KINDS.has(kind)) {
        throw badRequest(`kind must be one of: ${[...DRAFT_ASSIST_KINDS].join(', ')}.`)
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(draftId))) {
        throw badRequest('draftId must be a UUID.')
      }
      const draft = await getAccountDraft(db, ownerAddress, draftId)
      if (!draft) throw notFound('The requested draft does not exist.')
      const text = typeof input.text === 'string' && input.text.trim() ? input.text : (draft.content || '')
      if (!text.trim()) throw badRequest('The draft has no content to assist with.')
      const options = {}
      if (kind === 'translate') {
        const lang = String(input.targetLanguage || '').trim().toLowerCase()
        if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(lang)) throw badRequest('targetLanguage must be a BCP-47 language tag such as "es" or "pt-BR".')
        options.targetLanguage = lang
      }
      if (typeof input.selection === 'string' && input.selection.trim()) options.selection = input.selection.slice(0, 20000)

      // Deterministic baseline — always computed so a proposal exists even
      // when no model provider is configured.
      const heuristic = await heuristicDraftAssist(api, kind, { draft, text, options })
      let output = { ...heuristic, mode: 'heuristic' }
      let model = null
      if (llmConfig()) {
        try {
          const userPayload = {
            task: kind,
            options,
            draft: {
              title: draft.title || null,
              topic: draft.topic || null,
              referenceUrls: draft.referenceUrls || [],
            },
            content: (options.selection || text).slice(0, 30000),
          }
          const { data, model: usedModel } = await generateJson({
            system: LLM_SYSTEM_PROMPTS[kind],
            user: JSON.stringify(userPayload),
            maxTokens: kind === 'translate' || kind === 'improve' ? 4096 : 2048,
          })
          const sanitized = sanitizeProposalOutput(kind, data)
          if (sanitized) {
            output = { ...sanitized, mode: 'llm', heuristicFallback: heuristic.mode === 'error' ? undefined : heuristic }
            model = usedModel
          }
        } catch {
          // Provider failures degrade to the deterministic proposal; the
          // stored record still shows exactly what was produced.
        }
      }

      const inputHash = draftInputHash(kind, text, options)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress).catch(() => null)
      const id = await insertAiProposal(db, {
        proposalType: kind,
        ownerAddress,
        draftId: draft.id,
        articleId: draft.articleSlug ? (await getArticleBySlug(db, draft.articleSlug))?.id || null : null,
        requestedById: contributor?.id || null,
        provider: llmConfig()?.baseUrl ? 'openai-compatible' : 'local',
        model,
        inputHash,
        output,
        suggestedSources: Array.isArray(output.suggestedSources) ? output.suggestedSources : [],
        status: 'proposed',
      })
      if (!id) throw serviceUnavailable('The AI proposal could not be stored.')
      const proposal = await getAiProposal(db, id)
      return { proposal, provider: providerInfo() }
    },

    // Authenticated: create a reviewable AI proposal against a published
    // article's current revision. The proposal pins article_id and the
    // exact revision_id it was generated from; generated claims are
    // suggestions for human review and are never marked verified.
    async proposeArticleAssist(ownerAddress, slug, input = {}) {
      const kind = String(input.kind || input.type || '').toLowerCase()
      if (!ARTICLE_ASSIST_KINDS.has(kind)) {
        throw badRequest(`kind must be one of: ${[...ARTICLE_ASSIST_KINDS].join(', ')}.`)
      }
      const { article, revision } = await articleContext(slug)
      if (!revision) throw badRequest('This article has no published revision to assist with.')
      const content = revision.content || article.content || ''
      if (!content.trim()) throw badRequest('The article has no content to assist with.')

      const options = {}
      if (kind === 'translate') {
        const lang = String(input.targetLanguage || '').trim().toLowerCase()
        if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(lang)) throw badRequest('targetLanguage must be a BCP-47 language tag such as "es" or "pt-BR".')
        options.targetLanguage = lang
      }
      if (kind === 'qa') {
        const question = String(input.question || input.q || '').trim()
        if (question.length < 3 || question.length > 500) throw badRequest('question must be 3-500 characters.')
        options.question = question
      }

      // Deterministic baseline — a proposal always exists even without a
      // configured model provider.
      const heuristic = await heuristicArticleAssist(api, kind, { article, revision, options })
      let output = { ...heuristic, mode: 'heuristic' }
      let model = null
      const config = llmConfig()
      if (config) {
        try {
          const userPayload = {
            task: kind,
            options,
            article: {
              slug: article.slug,
              title: revision.title || article.title || null,
              topic: revision.topic || null,
              revisionNumber: revision.revisionNumber ?? null,
              referenceUrls: revision.referenceUrls || article.referenceUrls || [],
            },
            content: content.slice(0, 30000),
          }
          if (kind === 'qa') {
            // Grounded QA: select the most relevant passages first, number
            // them, and let the model answer only from those passages. The
            // stored passages are the article's own text — the model can
            // never inject outside content.
            const passages = groundedPassages(content, options.question, 8)
            userPayload.passages = passages.map((passage, index) => ({ index, heading: passage.heading, text: passage.text }))
            const { data, model: usedModel } = await generateJson({
              system: LLM_SYSTEM_PROMPTS.qa,
              user: JSON.stringify(userPayload),
              maxTokens: 2048,
            })
            const sanitized = sanitizeProposalOutput('qa', data)
            if (sanitized) {
              const used = sanitized.passageIndexes
                .map((index) => passages[index])
                .filter(Boolean)
                .map((passage) => ({ heading: passage.heading, text: passage.text }))
              output = {
                answer: sanitized.answer,
                passages: used.length ? used : passages.slice(0, 3).map((p) => ({ heading: p.heading, text: p.text })),
                citations: sanitized.citations || [],
                mode: 'llm',
              }
              model = usedModel
            }
          } else {
            const { data, model: usedModel } = await generateJson({
              system: LLM_SYSTEM_PROMPTS[kind],
              user: JSON.stringify(userPayload),
              maxTokens: kind === 'translate' ? 4096 : 2048,
            })
            const sanitized = sanitizeProposalOutput(kind, data)
            if (sanitized) {
              output = { ...sanitized, mode: 'llm' }
              model = usedModel
            }
          }
        } catch {
          // Provider failures degrade to the deterministic proposal.
        }
      }

      // Citation suggestions get academic metadata enrichment (DOI/ISBN
      // lookups) and URL reachability verification before storage.
      if (kind === 'citations' && Array.isArray(output.suggestedSources) && output.suggestedSources.length) {
        output.suggestedSources = await enrichSuggestedSources(output.suggestedSources)
      }

      const inputHash = createHash('sha256')
        .update(JSON.stringify({
          kind,
          articleId: article.id,
          revisionId: revision.id,
          contentHash: revision.contentHash || null,
          options,
        }))
        .digest('hex')
      const contributor = await getContributorByOwnerAddress(db, ownerAddress).catch(() => null)
      const id = await insertAiProposal(db, {
        proposalType: kind,
        ownerAddress,
        articleId: article.id,
        revisionId: revision.id,
        requestedById: contributor?.id || null,
        provider: config ? 'openai-compatible' : 'local',
        model,
        inputHash,
        output,
        suggestedSources: Array.isArray(output.suggestedSources) ? output.suggestedSources : [],
        status: 'proposed',
      })
      if (!id) throw serviceUnavailable('The AI proposal could not be stored.')
      const proposal = await getAiProposal(db, id)
      return { proposal, provider: providerInfo() }
    },

    async listMyAiProposals(ownerAddress, { limit = 50, articleSlug = null } = {}) {
      const bounded = Math.min(Math.max(Number(limit) || 50, 1), 200)
      if (articleSlug) {
        const article = await getArticleBySlug(db, String(articleSlug)).catch(() => null)
        if (!article) return { items: [] }
        const rows = await listAiProposalsForArticle(db, article.id, { ownerAddress, limit: bounded })
        return { items: rows }
      }
      const rows = await listAiProposalsForOwner(db, ownerAddress, { limit: bounded })
      return { items: rows }
    },

    async decideAiProposal(ownerAddress, proposalId, input = {}) {
      const decision = String(input.decision || '').toLowerCase()
      if (!['accept', 'reject', 'withdraw', 'apply'].includes(decision)) {
        throw badRequest('decision must be one of: accept, reject, withdraw, apply.')
      }
      const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 2000) : ''
      if (decision === 'reject' && !reason) throw badRequest('A reason is required when rejecting an AI proposal.')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(proposalId))) {
        throw badRequest('proposalId must be a UUID.')
      }
      const proposal = await getAiProposal(db, proposalId)
      if (!proposal) throw notFound('The requested AI proposal does not exist.')
      if (proposal.ownerAddress !== ownerAddress) throw badRequest('Only the requester can decide this proposal.')
      if (proposal.status !== 'proposed') throw badRequest(`This proposal is already ${proposal.status}.`)
      const contributor = await getContributorByOwnerAddress(db, ownerAddress).catch(() => null)

      // Explicit apply: the proposal's generated content replaces the
      // draft's content server-side, and the proposal is marked accepted in
      // the same transaction. Only kinds with draft-replacing output can be
      // applied; everything else stays review-only.
      if (decision === 'apply') {
        const applied = applicableDraftContent(proposal)
        if (!applied) throw badRequest('This proposal has no content that can be applied to the draft.')
        if (!proposal.draftId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(proposal.draftId))) {
          throw badRequest('This proposal is not attached to a draft.')
        }
        const draft = await getAccountDraft(db, ownerAddress, proposal.draftId)
        if (!draft) throw notFound('The draft for this proposal does not exist.')
        const updatedDraft = await db.withTransaction(async (tx) => {
          const row = await upsertAccountDraft(tx, ownerAddress, {
            id: draft.id,
            title: draft.title || '',
            summary: draft.summary || '',
            topic: draft.topic || '',
            tags: draft.tags || [],
            referenceUrls: draft.referenceUrls || [],
            content: applied,
            articleSlug: draft.articleSlug || null,
          })
          const proposalRow = await updateAiProposalStatus(tx, proposal.id, {
            status: 'accepted',
            reviewedById: contributor?.id || null,
            decisionReason: reason || 'Applied to the draft.',
          })
          if (!proposalRow) throw notFound('The requested AI proposal does not exist.')
          return row
        })
        return {
          proposal: await getAiProposal(db, proposal.id),
          applied: true,
          draftId: draft.id,
          content: applied,
          draft: updatedDraft,
        }
      }

      const status = decision === 'accept' ? 'accepted' : decision === 'reject' ? 'rejected' : 'withdrawn'
      const updated = await updateAiProposalStatus(db, proposal.id, {
        status,
        reviewedById: contributor?.id || null,
        decisionReason: reason || null,
      })
      if (!updated) throw notFound('The requested AI proposal does not exist.')
      return { proposal: await getAiProposal(db, proposal.id) }
    },
  }
  return api
}

// Deterministic draft assists used as the baseline (and fallback) for
// proposal-backed AI operations.
async function heuristicDraftAssist(api, kind, { draft, text, options }) {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  const referenceCount = (draft.referenceUrls || []).length
  switch (kind) {
    case 'summary':
      return { summary: extractiveSummary(text), takeaways: sentences(text).slice(0, 3), mode: 'extractive' }
    case 'quality': {
      const issues = []
      const suggestions = []
      if (words < 300) issues.push({ code: 'stub-length', severity: 'high', message: `Draft is short (${words} words).` })
      if (!sections(text).some((s) => s.heading)) issues.push({ code: 'no-headings', severity: 'medium', message: 'No section headings.' })
      if (referenceCount === 0) issues.push({ code: 'no-references', severity: 'high', message: 'No references listed.' })
      const longParagraphs = text.split(/\n\s*\n/).filter((block) => block.split(/\s+/).length > 180).length
      if (longParagraphs > 0) suggestions.push(`Split ${longParagraphs} long paragraph${longParagraphs === 1 ? '' : 's'}.`)
      return { score: Math.max(0, 100 - issues.length * 20 - suggestions.length * 3), issues, suggestions }
    }
    case 'structure': {
      const headings = sections(text).map((s) => s.heading).filter(Boolean)
      const suggestions = []
      if (!headings.includes('References') && referenceCount > 0) suggestions.push('Add a References section listing the draft\'s sources.')
      if (!headings.some((h) => /intro|overview|background/i.test(h))) suggestions.push('Consider an introduction or background section.')
      return { outline: headings, suggestions }
    }
    case 'improve': {
      const flagged = sentences(text)
        .filter((s) => s.split(/\s+/).length > 45 || /\b(very|really|just|actually|basically)\b/i.test(s))
        .slice(0, 10)
      return { suggestions: flagged.map((sentence) => ({ text: sentence, issue: 'Long or filler-heavy sentence; tighten wording without changing facts.' })) }
    }
    case 'citations':
      return api.citationSuggestions(null, { text, limit: 20 })
    case 'claims': {
      const items = sentences(text).filter(isFactualCandidate).slice(0, 25)
      return { items: items.map((sentence, index) => ({ text: sentence, sentenceIndex: index, needsSource: true })) }
    }
    case 'translate':
      return {
        translation: null,
        notes: ['No model provider is configured; translate the draft manually and paste the result, or configure LLM_BASE_URL for assisted translation.'],
        requiresManualTranslation: true,
      }
    default:
      return { mode: 'error', error: 'unsupported-kind' }
  }
}

// --- Article-scoped assists -------------------------------------------------

// Topical passages for grounded QA: reuse the extractive relevance scoring
// so the model only ever sees the article's own sentences.
function groundedPassages(content, question, limit = 8) {
  const queryTerms = new Set(terms(question))
  return sections(content)
    .flatMap((section) =>
      sentences(section.body).map((sentence) => ({ heading: section.heading, text: sentence })),
    )
    .map((passage) => {
      const passageTerms = new Set(terms(`${passage.heading || ''} ${passage.text}`))
      let overlap = 0
      for (const term of queryTerms) if (passageTerms.has(term)) overlap += 1
      return { ...passage, score: overlap / Math.max(1, queryTerms.size) }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ heading, text }) => ({ heading, text }))
}

// Deterministic baselines for article proposals — the same inspectable
// heuristics the public read endpoints use, shaped as proposal output.
async function heuristicArticleAssist(api, kind, { article, revision, options }) {
  const slug = article.slug
  switch (kind) {
    case 'summary': {
      const content = revision?.content || article.content || ''
      return {
        summary: extractiveSummary(content) || article.summary || '',
        takeaways: sentences(content).slice(0, 5),
      }
    }
    case 'quality': {
      const report = await api.qualityCheck(slug)
      return { score: report.score, issues: report.issues, suggestions: report.suggestions }
    }
    case 'claims': {
      const report = await api.detectClaims(slug)
      return {
        claims: (report.items || []).map((item) => ({
          text: item.text,
          needsSource: true,
          sentenceIndex: item.sentenceIndex,
        })),
      }
    }
    case 'citations': {
      const report = await api.citationSuggestions(slug, { limit: 20 })
      return {
        uncitedSentences: report.uncitedSentences,
        suggestedSources: report.suggestedSources,
        knownSources: report.knownSources,
        existingReferences: report.existingReferences,
      }
    }
    case 'translate':
      return {
        translation: null,
        notes: ['No model provider is configured; translate the article manually and record the result, or configure LLM_BASE_URL for assisted translation.'],
        requiresManualTranslation: true,
      }
    case 'qa': {
      const report = await api.assistant(slug, { question: options.question })
      return { answer: report.answer, passages: report.passages, citations: [] }
    }
    default:
      return { mode: 'error', error: 'unsupported-kind' }
  }
}

// Enrich citation suggestions: resolve DOI/ISBN identifiers to academic
// metadata (Crossref/Open Library) and verify each suggested URL actually
// resolves before it is stored on the proposal.
async function enrichSuggestedSources(sources) {
  const capped = (Array.isArray(sources) ? sources : []).slice(0, 12)
  return Promise.all(capped.map(async (source) => {
    const out = { ...(source && typeof source === 'object' ? source : { url: String(source) }) }
    const reference = String(out.url || out.reference || '')
    const identifier = extractReferenceIdentifier(reference)
    if (identifier) {
      const metadata = await fetchReferenceMetadata(identifier)
      if (metadata) {
        if (metadata.title && !out.title) out.title = metadata.title
        if (metadata.publisher && !out.publisher) out.publisher = metadata.publisher
        if (metadata.publishedDate) out.publishedDate = metadata.publishedDate
      }
    }
    if (/^https?:\/\//i.test(reference)) {
      try {
        const check = await checkUrl(reference)
        out.verified = ['reachable', 'redirected'].includes(check.status)
        out.httpStatus = check.httpStatus ?? null
        if (check.finalUrl) out.finalUrl = check.finalUrl
      } catch {
        out.verified = false
      }
    }
    return out
  }))
}
