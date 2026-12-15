'use client'

// Same-origin /api/content/* calls carry the httpOnly session cookie
// automatically; no explicit auth headers are needed.

import type {
  ApiAiAssistant,
  ApiAiProposal,
  ApiAiCitations,
  ApiAiClaimsDetect,
  ApiAiDuplicates,
  ApiAiQuality,
  ApiAiSummary,
  ApiArchiveRecord,
  ApiArchiveStatus,
  ApiArticleAnalytics,
  ApiArticleArchive,
  ApiArticleClaims,
  ApiArticleTransparency,
  ApiArticleTranslations,
  ApiTranslationProposal,
  ApiTranslationProposalHistory,
  ApiDigest,
  ApiEntity,
  ApiEntityDetail,
  ApiEntityLink,
  ApiEntityRelation,
  ApiFollows,
  ApiKnowledgeGaps,
  ApiPlatformAnalytics,
  ApiPlatformTransparency,
  ApiQualifications,
  ApiQualificationEvent,
  ApiClaimDecision,
  ApiClaimDetail,
  ApiClaimSources,
  ApiClaimAssessmentHistory,
  ApiClaimAssessment,
  ApiArchiveSnapshot,
  ApiTopicQualifications,
} from './api-schemas'

export type {
  ApiAiAssistant,
  ApiAiProposal,
  ApiAiCitations,
  ApiAiClaimsDetect,
  ApiAiDuplicates,
  ApiAiQuality,
  ApiAiSummary,
  ApiArchiveRecord,
  ApiArchiveStatus,
  ApiArticleAnalytics,
  ApiArticleArchive,
  ApiArticleClaims,
  ApiArticleTransparency,
  ApiArticleTranslations,
  ApiTranslationProposal,
  ApiTranslationProposalHistory,
  ApiDigest,
  ApiEntity,
  ApiEntityDetail,
  ApiEntityLink,
  ApiEntityRelation,
  ApiFollows,
  ApiKnowledgeGaps,
  ApiPlatformAnalytics,
  ApiPlatformTransparency,
  ApiQualifications,
  ApiQualificationEvent,
  ApiClaimDecision,
  ApiClaimDetail,
  ApiClaimSources,
  ApiClaimAssessmentHistory,
  ApiClaimAssessment,
  ApiArchiveSnapshot,
  ApiTopicQualifications,
}

async function expansionFetch(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`/api/content${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers || {}) },
    cache: 'no-store',
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(body?.error?.message || `The request failed (${response.status}).`)
  }
  return body
}

const enc = encodeURIComponent
const json = (body: unknown) => JSON.stringify(body)

// --- Public reads ------------------------------------------------------------

export const trustApi = {
  platformTransparency: (limit = 500) =>
    expansionFetch(`/transparency?limit=${limit}`) as Promise<ApiPlatformTransparency>,
  archiveStatus: () => expansionFetch('/archive') as Promise<ApiArchiveStatus>,
  platformAnalytics: (days = 30) =>
    expansionFetch(`/analytics?days=${days}`) as Promise<ApiPlatformAnalytics>,
  articleClaims: (slug: string) =>
    expansionFetch(`/articles/${enc(slug)}/claims`) as Promise<ApiArticleClaims>,
  articleClaim: (slug: string, claimId: string) =>
    expansionFetch(`/articles/${enc(slug)}/claims/${enc(claimId)}`) as Promise<ApiClaimDetail>,
  claimSources: (slug: string, claimId: string) =>
    expansionFetch(`/articles/${enc(slug)}/claims/${enc(claimId)}/sources`) as Promise<ApiClaimSources>,
  claimAssessmentHistory: (slug: string, claimId: string) =>
    expansionFetch(`/articles/${enc(slug)}/claims/${enc(claimId)}/assessment-history`) as Promise<ApiClaimAssessmentHistory>,
  archiveSnapshot: (slug: string, revisionRef: string) =>
    expansionFetch(`/articles/${enc(slug)}/archive/${enc(revisionRef)}`) as Promise<ApiArchiveSnapshot>,
  archiveSnapshotByHash: (hash: string) =>
    expansionFetch(`/archive/snapshots/${enc(hash)}`) as Promise<ApiArchiveSnapshot>,
  articleTransparency: (slug: string) =>
    expansionFetch(`/articles/${enc(slug)}/transparency`) as Promise<ApiArticleTransparency>,
  articleArchive: (slug: string) =>
    expansionFetch(`/articles/${enc(slug)}/archive`) as Promise<ApiArticleArchive>,
  articleAnalytics: (slug: string, days = 30) =>
    expansionFetch(`/articles/${enc(slug)}/analytics?days=${days}`) as Promise<ApiArticleAnalytics>,
  articleTranslations: (slug: string) =>
    expansionFetch(`/articles/${enc(slug)}/translations`) as Promise<ApiArticleTranslations>,
}

export const entityApi = {
  list: (options: { type?: string; q?: string; cursor?: string; limit?: number } = {}) => {
    const params = new URLSearchParams()
    if (options.type) params.set('type', options.type)
    if (options.q) params.set('q', options.q)
    if (options.cursor) params.set('cursor', options.cursor)
    params.set('limit', String(options.limit || 30))
    return expansionFetch(`/entities?${params}`) as Promise<{ items: ApiEntity[]; nextCursor?: string | null }>
  },
  get: (slug: string) => expansionFetch(`/entities/${enc(slug)}`) as Promise<ApiEntityDetail>,
  articles: (slug: string) => expansionFetch(`/entities/${enc(slug)}/articles`) as Promise<{ items: ApiEntityLink[] }>,
  relations: (slug: string) => expansionFetch(`/entities/${enc(slug)}/relations`) as Promise<{ items: ApiEntityRelation[] }>,
}

export const aiApi = {
  knowledgeGaps: (limit = 50) => expansionFetch(`/knowledge-gaps?limit=${limit}`) as Promise<ApiKnowledgeGaps>,
  summary: (slug: string) => expansionFetch(`/articles/${enc(slug)}/ai/summary`) as Promise<ApiAiSummary>,
  quality: (slug: string) => expansionFetch(`/articles/${enc(slug)}/ai/quality`) as Promise<ApiAiQuality>,
  duplicates: (slug: string) => expansionFetch(`/articles/${enc(slug)}/ai/duplicates`) as Promise<ApiAiDuplicates>,
  detectClaims: (slug: string) => expansionFetch(`/articles/${enc(slug)}/ai/claims-detect`) as Promise<ApiAiClaimsDetect>,
  assistant: (slug: string, question: string) =>
    expansionFetch(`/articles/${enc(slug)}/ai/assistant?q=${enc(question)}`) as Promise<ApiAiAssistant>,
  citationSuggestions: (slug: string) =>
    expansionFetch(`/articles/${enc(slug)}/ai/citation-suggestions`) as Promise<ApiAiCitations>,
}

export function recordArticleView(slug: string) {
  return expansionFetch(`/articles/${enc(slug)}/view`, { method: 'POST', body: '{}' })
    .catch(() => null)
}

// Authenticated, reviewable AI proposals against a published article's
// current revision. Generated output is stored as a proposal — it is never
// applied to the article directly.
export const aiProposalApi = {
  articleProposals: (slug: string) =>
    expansionFetch(`/me/ai-proposals?article=${enc(slug)}`) as Promise<{ items: ApiAiProposal[] }>,
  myProposals: (options: { articleSlug?: string; limit?: number } = {}) => {
    const params = new URLSearchParams()
    if (options.articleSlug) params.set('article', options.articleSlug)
    if (options.limit) params.set('limit', String(options.limit))
    const query = params.toString()
    return expansionFetch(`/me/ai-proposals${query ? `?${query}` : ''}`) as Promise<{ items: ApiAiProposal[] }>
  },
  // Model-assisted topic-gap analysis; the result is a reviewable proposal.
  knowledgeGapAnalysis: (input: { topic?: string; articleSlug?: string }) =>
    expansionFetch('/me/knowledge-gaps', { method: 'POST', body: json(input) }) as Promise<{ proposal: ApiAiProposal; provider?: { enabled?: boolean; provider?: string | null; model?: string | null } }>,
  createArticleProposal: (slug: string, input: { kind: string; question?: string; targetLanguage?: string }) =>
    expansionFetch(`/me/articles/${enc(slug)}/ai/${enc(input.kind)}`, { method: 'POST', body: json(input) }) as Promise<{ proposal: ApiAiProposal; provider?: { enabled?: boolean; provider?: string | null; model?: string | null } }>,
  decide: (proposalId: string, input: { decision: 'accept' | 'reject' | 'withdraw' | 'apply'; reason?: string }) =>
    expansionFetch(`/me/ai-proposals/${enc(proposalId)}/decision`, { method: 'POST', body: json(input) }) as Promise<{ proposal: ApiAiProposal; applied?: boolean; content?: string }>,
}

// Engagement events (saves, follows, completions, ...) are recorded
// server-side by the authenticated action that caused them; there is no
// public engagement endpoint.

// --- Authenticated account actions -------------------------------------------

export const watchApi = {
  follows: () => expansionFetch('/me/follows') as Promise<ApiFollows>,
  followArticle: (slug: string, following: boolean) =>
    expansionFetch(`/me/follows/articles/${enc(slug)}`, { method: following ? 'PUT' : 'DELETE', body: following ? '{}' : undefined }),
  followContributor: (ref: string, following: boolean) =>
    expansionFetch(`/me/follows/contributors/${enc(ref)}`, { method: following ? 'PUT' : 'DELETE', body: following ? '{}' : undefined }),
  digest: (send = false) =>
    send
      ? expansionFetch('/me/digest', { method: 'POST', body: json({ send: true }) }) as Promise<ApiDigest>
      : expansionFetch('/me/digest') as Promise<ApiDigest>,
  qualifications: () => expansionFetch('/me/reviewer-qualifications') as Promise<ApiQualifications>,
  pendingQualifications: () => expansionFetch('/me/reviewer-qualifications/pending') as Promise<ApiQualifications>,
  topicQualifications: (topicRef: string) =>
    expansionFetch(`/me/reviewer-qualifications/topics/${enc(topicRef)}`) as Promise<ApiTopicQualifications>,
  requestQualification: (input: { topic: string; note?: string }) =>
    expansionFetch('/me/reviewer-qualifications', { method: 'POST', body: json(input) }),
  decideQualification: (contributorRef: string, input: { topic: string; status: 'approved' | 'rejected' | 'revoked'; reason?: string }) =>
    expansionFetch(`/me/reviewer-qualifications/decisions/${enc(contributorRef)}`, { method: 'POST', body: json(input) }),
  qualificationHistory: () => expansionFetch('/me/reviewer-qualifications/history') as Promise<{ items: ApiQualificationEvent[] }>,
  revokeAllQualifications: (contributorRef: string, input: { reason?: string } = {}) =>
    expansionFetch(`/me/reviewer-qualifications/${enc(contributorRef)}/revoke-all`, { method: 'POST', body: json(input) }),
}

export const claimApi = {
  mine: () => expansionFetch('/me/claims') as Promise<{ items: ApiArticleClaims['items'] }>,
  create: (slug: string, input: { claimText: string; revisionId?: string; referenceIndex?: number; evidenceUrls?: string[] }) =>
    expansionFetch(`/me/articles/${enc(slug)}/claims`, { method: 'POST', body: json(input) }),
  remove: (claimId: string) => expansionFetch(`/me/claims/${enc(claimId)}`, { method: 'DELETE' }),
  decide: (claimId: string, input: { status: 'active' | 'verified' | 'disputed' | 'retracted'; reason: string; evidenceUrls?: string[] }) =>
    expansionFetch(`/me/claims/${enc(claimId)}/decide`, { method: 'POST', body: json(input) }) as Promise<ApiClaimDecision>,
  assessSource: (claimId: string, input: { claimSourceId: string; verdict: string; rationale?: string }) =>
    expansionFetch(`/me/claims/${enc(claimId)}/source-assessments`, { method: 'POST', body: json(input) }) as Promise<ApiClaimAssessment>,
}

export const entityAdminApi = {
  mine: () => expansionFetch('/me/entities') as Promise<{ items: ApiEntity[] }>,
  create: (input: { type: string; name: string; slug?: string; description?: string }) =>
    expansionFetch('/me/entities', { method: 'POST', body: json(input) }) as Promise<{ entity: ApiEntity }>,
  update: (slug: string, input: { name?: string; description?: string }) =>
    expansionFetch(`/me/entities/${enc(slug)}`, { method: 'PATCH', body: json(input) }) as Promise<{ entity: ApiEntity }>,
  proposeRelation: (input: { source: string; target: string; relationType: string }) =>
    expansionFetch('/me/entity-relations', { method: 'POST', body: json(input) }),
  decideRelation: (relationId: string, status: 'accepted' | 'rejected') =>
    expansionFetch(`/me/entity-relations/${enc(relationId)}/decide`, { method: 'POST', body: json({ status }) }),
  articleEntities: (slug: string) =>
    expansionFetch(`/me/articles/${enc(slug)}/entities`) as Promise<{ items: ApiEntityLink[] }>,
  linkArticleEntity: (slug: string, input: { entity: string; role?: string }) =>
    expansionFetch(`/me/articles/${enc(slug)}/entities`, { method: 'POST', body: json(input) }),
  unlinkArticleEntity: (slug: string, entity: string) =>
    expansionFetch(`/me/articles/${enc(slug)}/entities`, { method: 'DELETE', body: json({ entity }) }),
}

export const translationApi = {
  link: (slug: string, input: { translationSlug: string; language?: string }) =>
    expansionFetch(`/me/articles/${enc(slug)}/translations`, { method: 'POST', body: json(input) }),
  unlink: (slug: string, translationSlug: string) =>
    expansionFetch(`/me/articles/${enc(slug)}/translations`, { method: 'DELETE', body: json({ translationSlug }) }),
  setLanguage: (slug: string, language: string) =>
    expansionFetch(`/me/articles/${enc(slug)}/language`, { method: 'PUT', body: json({ language }) }),
  proposals: (slug: string) =>
    expansionFetch(`/articles/${enc(slug)}/translation-proposals`) as Promise<ApiTranslationProposalHistory>,
  createProposal: (slug: string, input: { targetLanguage: string; targetArticleSlug?: string; translatedContentHash?: string }) =>
    expansionFetch(`/me/articles/${enc(slug)}/translation-proposals`, { method: 'POST', body: json(input) }),
  myProposals: () => expansionFetch('/me/translation-proposals') as Promise<{ items: ApiTranslationProposal[] }>,
  proposalInbox: () => expansionFetch('/me/translation-proposals/inbox') as Promise<{ items: ApiTranslationProposal[] }>,
  submitProposal: (proposalId: string, input: { translatedContentHash?: string; targetArticleSlug?: string } = {}) =>
    expansionFetch(`/me/translation-proposals/${enc(proposalId)}/submit`, { method: 'POST', body: json(input) }),
  reviewProposal: (proposalId: string, input: { decision: 'approved' | 'rejected'; reason: string }) =>
    expansionFetch(`/me/translation-proposals/${enc(proposalId)}/review`, { method: 'POST', body: json(input) }),
  withdrawProposal: (proposalId: string) =>
    expansionFetch(`/me/translation-proposals/${enc(proposalId)}/withdraw`, { method: 'POST', body: json({}) }),
}

export type ArchiveActionResult =
  | { articleSlug: string; record?: ApiArchiveRecord }
  | { articleSlug: string; archived: number; items: ApiArchiveRecord[] }

export const archiveApi = {
  archiveArticle: (slug: string, input: { revisionId?: string; revisionNumber?: number; all?: boolean } = {}) =>
    expansionFetch(`/me/articles/${enc(slug)}/archive`, { method: 'POST', body: json(input) }) as Promise<ArchiveActionResult>,
}
