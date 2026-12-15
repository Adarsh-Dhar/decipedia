import 'server-only'
import { z } from 'zod'
import { apiRequest, type AuthSessionProvider } from './api-client'
import {
  activityPageSchema,
  articleDetailSchema,
  articleRelationsResponseSchema,
  articleProposalsResponseSchema,
  articleReviewsResponseSchema,
  articleDisputesResponseSchema,
  disputeListResponseSchema,
  disputeResponseSchema,
  proposalListResponseSchema,
  proposalResponseSchema,
  collaborationCompareResponseSchema,
  collaborationListResponseSchema,
  collaborationMemberResponseSchema,
  collaborationSnapshotsResponseSchema,
  collaborationSubmitResponseSchema,
  collaborationWorkspaceResponseSchema,
  retractionResponseSchema,
  articleSourcesResponseSchema,
  discussionDeleteResponseSchema,
  discussionListResponseSchema,
  discussionReportResponseSchema,
  discussionResponseSchema,
  knowledgeGraphSchema,
  preparedPublicationSchema,
  preparePublicationRequestSchema,
  publicationStatusResponseSchema,
  submitPublicationRequestSchema,
  articlePageSchema,
  articleForksResponseSchema,
  articleForkSourceResponseSchema,
  apiKeyCreateResponseSchema,
  apiKeyListResponseSchema,
  apiKeyRevokeResponseSchema,
  attributionCertificateSchema,
  certificateResponseSchema,
  certificateVerifyResponseSchema,
  contributorDetailSchema,
  contributorLinkResponseSchema,
  contributorPageSchema,
  accountDraftListSchema,
  accountDraftResponseSchema,
  accountDraftDeleteSchema,
  bookmarkListSchema,
  bookmarkResponseSchema,
  preferencesSchema,
  profileResponseSchema,
  profileUpdateResponseSchema,
  healthSchema,
  contributionPageSchema,
  currentUserResponseSchema,
  moderationReportListResponseSchema,
  moderationActionResponseSchema,
  reportTransitionResponseSchema,
  notificationPageSchema,
  notificationResponseSchema,
  relationResponseSchema,
  reviewRequestResponseSchema,
  reviewRequestSchema,
  reviewSubmitResponseSchema,
  revisionComparisonSchema,
  revisionDetailResponseSchema,
  revisionPageSchema,
  searchResponseSchema,
  topicDetailSchema,
  topicPageSchema,
  articleProvenanceSchema,
  articleRecheckResponseSchema,
  articleSourceHistoryResponseSchema,
  bookmarkCollectionListSchema,
  bookmarkCollectionResponseSchema,
  bookmarkExportSchema,
  bookmarkUpdateResponseSchema,
  contributorExpertiseSchema,
  draftReferenceCheckSchema,
  sharedBookmarkCollectionSchema,
  topicFollowListSchema,
  topicFollowResponseSchema,
  communitySchema,
  communityPageSchema,
  communityMembersResponseSchema,
  communityArticlesResponseSchema,
  communityDetailResponseSchema,
  communityResponseSchema,
  communityJoinResponseSchema,
  communityItemResponseSchema,
  communityGenericResponseSchema,
  learningPathSchema,
  learningPathPageSchema,
  learningPathResponseSchema,
  governanceProposalSchema,
  governanceProposalPageSchema,
  governanceProposalResponseSchema,
  governanceCloseResponseSchema,
  articleClaimsResponseSchema,
  claimSourcesResponseSchema,
  claimAssessmentHistoryResponseSchema,
  claimAssessmentResponseSchema,
  articleTransparencySchema,
  platformTransparencySchema,
  archiveStatusSchema,
  articleArchiveResponseSchema,
  archiveActionResponseSchema,
  articleAnalyticsSchema,
  platformAnalyticsSchema,
  articleTranslationsResponseSchema,
  viewResponseSchema,
  translationLinkResponseSchema,
  articleLanguageResponseSchema,
  entityPageSchema,
  entityDetailSchema,
  entityArticlesResponseSchema,
  entityRelationsResponseSchema,
  entityListResponseSchema,
  entityResponseSchema,
  entityRelationResponseSchema,
  entityLinkResponseSchema,
  articleEntitiesResponseSchema,
  knowledgeGapsResponseSchema,
  aiSummarySchema,
  aiQualitySchema,
  aiDuplicatesSchema,
  aiClaimsDetectSchema,
  aiAssistantSchema,
  aiCitationsSchema,
  aiProposalListResponseSchema,
  aiProposalResponseSchema,
  followsResponseSchema,
  followToggleResponseSchema,
  digestResponseSchema,
  qualificationsResponseSchema,
  qualificationActionResponseSchema,
  qualificationHistoryResponseSchema,
  topicQualificationsResponseSchema,
  revokeAllQualificationsResponseSchema,
  claimListResponseSchema,
  claimResponseSchema,
  claimDeleteResponseSchema,
  claimDetailResponseSchema,
  claimDecisionResponseSchema,
  archiveSnapshotResponseSchema,
  type ApiEntity,
  type ApiEntityPage,
  type ApiEntityDetail,
  type ApiEntityRelation,
  type ApiEntityLink,
  type ApiArticleClaim,
  type ApiArticleClaims,
  type ApiArticleTransparency,
  type ApiPlatformTransparency,
  type ApiArchiveStatus,
  type ApiArticleArchive,
  type ApiArchiveRecord,
  type ApiArticleAnalytics,
  type ApiPlatformAnalytics,
  type ApiArticleTranslations,
  type ApiKnowledgeGaps,
  type ApiAiSummary,
  type ApiAiQuality,
  type ApiAiDuplicates,
  type ApiAiClaimsDetect,
  type ApiAiAssistant,
  type ApiAiCitations,
  type ApiAiProposal,
  type ApiFollows,
  type ApiDigest,
  type ApiQualification,
  type ApiQualifications,
  type ApiTopicQualifications,
  type ApiRevokeAllQualifications,
  type ApiClaimDetail,
  type ApiClaimDecision,
  type ApiArchiveSnapshot,
  type ApiCommunity,
  type ApiCommunityMember,
  type ApiCommunityArticle,
  type ApiLearningPath,
  type ApiGovernanceProposal,
  type ApiActivityEvent,
  type ApiArticle,
  type ApiArticleRelation,
  type ApiClaimDispute,
  type ApiEditProposal,
  type ApiCollaborationWorkspace,
  type ApiArticleSummary,
  type ApiContributor,
  type ApiDiscussion,
  type ApiKnowledgeGraph,
  type ApiModerationReport,
  type ApiNotification,
  type ApiReviewRequest,
  type ApiPage,
  type ApiRevision,
  type ApiRevisionDetail,
  type ApiSearchHit,
  type ApiTopic,
} from './api-schemas'

export type ApiRepositories = ReturnType<typeof createApiRepositories>
export type ApiListQuery = { cursor?: string; limit?: number }
export type ApiArticleQuery = ApiListQuery & { query?: string; topic?: string; tag?: string; author?: string; language?: string; sort?: 'updated' | 'reading' | 'revisions' }

function queryString(values: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '') search.set(key, String(value))
  const serialized = search.toString()
  return serialized ? `?${serialized}` : ''
}

function pathSegment(value: string) { return encodeURIComponent(value) }

export function createApiRepositories(auth?: AuthSessionProvider) {
  const get = <T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal) => apiRequest({ path, schema, auth, init: { method: 'GET', signal } })
  const post = <T>(path: string, schema: z.ZodType<T>, body: unknown, signal?: AbortSignal) => apiRequest({ path, schema, auth, init: { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), signal } })
  const patch = <T>(path: string, schema: z.ZodType<T>, body: unknown, signal?: AbortSignal) => apiRequest({ path, schema, auth, init: { method: 'PATCH', body: JSON.stringify(body), signal } })
  const put = <T>(path: string, schema: z.ZodType<T>, body: unknown, signal?: AbortSignal) => apiRequest({ path, schema, auth, init: { method: 'PUT', body: JSON.stringify(body), signal } })
  const del = <T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal) => apiRequest({ path, schema, auth, init: { method: 'DELETE', signal } })
  const delBody = <T>(path: string, schema: z.ZodType<T>, body: unknown, signal?: AbortSignal) => apiRequest({ path, schema, auth, init: { method: 'DELETE', body: JSON.stringify(body), signal } })

  return {
    health: (signal?: AbortSignal) => get('health', healthSchema, signal),
    articles: {
      list: (query: ApiArticleQuery = {}, signal?: AbortSignal): Promise<ApiPage<ApiArticleSummary>> => get(`articles${queryString({ q: query.query, topic: query.topic, tag: query.tag, author: query.author, language: query.language, sort: query.sort, cursor: query.cursor, limit: query.limit })}`, articlePageSchema, signal),
      async get(slug: string, signal?: AbortSignal): Promise<ApiArticle | undefined> {
        try { return (await get(`articles/${pathSegment(slug)}`, articleDetailSchema, signal)).article }
        catch (error) { if (isNotFound(error)) return undefined; throw error }
      },
      reviews: (slug: string, signal?: AbortSignal) => get(`articles/${pathSegment(slug)}/reviews`, articleReviewsResponseSchema, signal),
      sources: (slug: string, options: { revision?: string; signal?: AbortSignal } = {}) =>
        get(`articles/${pathSegment(slug)}/sources${queryString({ revision: options.revision })}`, articleSourcesResponseSchema, options.signal),
      sourcesHistory: (slug: string, signal?: AbortSignal) =>
        get(`articles/${pathSegment(slug)}/sources/history`, articleSourceHistoryResponseSchema, signal),
      provenance: (slug: string, signal?: AbortSignal) =>
        get(`articles/${pathSegment(slug)}/provenance`, articleProvenanceSchema, signal),
      discussions: (slug: string, signal?: AbortSignal) => get(`articles/${pathSegment(slug)}/discussions`, discussionListResponseSchema, signal),
      relations: (slug: string, signal?: AbortSignal) => get(`articles/${pathSegment(slug)}/relations`, articleRelationsResponseSchema, signal),
      proposals: (slug: string, signal?: AbortSignal) => get(`articles/${pathSegment(slug)}/proposals`, articleProposalsResponseSchema, signal),
      disputes: (slug: string, signal?: AbortSignal) => get(`articles/${pathSegment(slug)}/disputes`, articleDisputesResponseSchema, signal),
      forks: (slug: string, signal?: AbortSignal) => get(`articles/${pathSegment(slug)}/forks`, articleForksResponseSchema, signal),
      forkSource: (slug: string, signal?: AbortSignal) => get(`articles/${pathSegment(slug)}/fork-source`, articleForkSourceResponseSchema, signal),
      claims: (slug: string, options: { revision?: string; status?: string; signal?: AbortSignal } = {}) =>
        get(`articles/${pathSegment(slug)}/claims${queryString({ revision: options.revision, status: options.status })}`, articleClaimsResponseSchema, options.signal),
      claim: (slug: string, claimId: string, signal?: AbortSignal): Promise<ApiClaimDetail> =>
        get(`articles/${pathSegment(slug)}/claims/${pathSegment(claimId)}`, claimDetailResponseSchema, signal),
      claimSources: (slug: string, claimId: string, signal?: AbortSignal) =>
        get(`articles/${pathSegment(slug)}/claims/${pathSegment(claimId)}/sources`, claimSourcesResponseSchema, signal),
      claimAssessmentHistory: (slug: string, claimId: string, signal?: AbortSignal) =>
        get(`articles/${pathSegment(slug)}/claims/${pathSegment(claimId)}/assessment-history`, claimAssessmentHistoryResponseSchema, signal),
      transparency: (slug: string, signal?: AbortSignal): Promise<ApiArticleTransparency> =>
        get(`articles/${pathSegment(slug)}/transparency`, articleTransparencySchema, signal),
      archive: (slug: string, signal?: AbortSignal): Promise<ApiArticleArchive> =>
        get(`articles/${pathSegment(slug)}/archive`, articleArchiveResponseSchema, signal),
      archiveSnapshot: (slug: string, revisionRef: string, signal?: AbortSignal): Promise<ApiArchiveSnapshot> =>
        get(`articles/${pathSegment(slug)}/archive/${pathSegment(revisionRef)}`, archiveSnapshotResponseSchema, signal),
      analytics: (slug: string, options: { days?: number; signal?: AbortSignal } = {}): Promise<ApiArticleAnalytics> =>
        get(`articles/${pathSegment(slug)}/analytics${queryString({ days: options.days })}`, articleAnalyticsSchema, options.signal),
      translations: (slug: string, signal?: AbortSignal): Promise<ApiArticleTranslations> =>
        get(`articles/${pathSegment(slug)}/translations`, articleTranslationsResponseSchema, signal),
      recordView: (slug: string, signal?: AbortSignal): Promise<{ articleSlug: string; counted: boolean }> =>
        post(`articles/${pathSegment(slug)}/view`, viewResponseSchema, {}, signal),
    },
    trust: {
      platformTransparency: (options: { limit?: number; signal?: AbortSignal } = {}): Promise<ApiPlatformTransparency> =>
        get(`transparency${queryString({ limit: options.limit })}`, platformTransparencySchema, options.signal),
      archiveStatus: (signal?: AbortSignal): Promise<ApiArchiveStatus> =>
        get('archive', archiveStatusSchema, signal),
      archiveSnapshotByHash: (hash: string, signal?: AbortSignal): Promise<ApiArchiveSnapshot> =>
        get(`archive/snapshots/${pathSegment(hash)}`, archiveSnapshotResponseSchema, signal),
      platformAnalytics: (options: { days?: number; limit?: number; signal?: AbortSignal } = {}): Promise<ApiPlatformAnalytics> =>
        get(`analytics${queryString({ days: options.days, limit: options.limit })}`, platformAnalyticsSchema, options.signal),
    },
    entities: {
      list: (query: { type?: string; q?: string } & ApiListQuery = {}, signal?: AbortSignal): Promise<ApiEntityPage> =>
        get(`entities${queryString({ type: query.type, q: query.q, cursor: query.cursor, limit: query.limit })}`, entityPageSchema, signal),
      async get(slug: string, signal?: AbortSignal): Promise<ApiEntityDetail | undefined> {
        try { return await get(`entities/${pathSegment(slug)}`, entityDetailSchema, signal) }
        catch (error) { if (isNotFound(error)) return undefined; throw error }
      },
      articles: (slug: string, signal?: AbortSignal): Promise<{ items: ApiEntityLink[] }> =>
        get(`entities/${pathSegment(slug)}/articles`, entityArticlesResponseSchema, signal),
      relations: (slug: string, signal?: AbortSignal): Promise<{ items: ApiEntityRelation[] }> =>
        get(`entities/${pathSegment(slug)}/relations`, entityRelationsResponseSchema, signal),
    },
    ai: {
      knowledgeGaps: (options: { limit?: number; signal?: AbortSignal } = {}): Promise<ApiKnowledgeGaps> =>
        get(`knowledge-gaps${queryString({ limit: options.limit })}`, knowledgeGapsResponseSchema, options.signal),
      summary: (slug: string, signal?: AbortSignal): Promise<ApiAiSummary> =>
        get(`articles/${pathSegment(slug)}/ai/summary`, aiSummarySchema, signal),
      quality: (slug: string, signal?: AbortSignal): Promise<ApiAiQuality> =>
        get(`articles/${pathSegment(slug)}/ai/quality`, aiQualitySchema, signal),
      duplicates: (slug: string, options: { limit?: number; signal?: AbortSignal } = {}): Promise<ApiAiDuplicates> =>
        get(`articles/${pathSegment(slug)}/ai/duplicates${queryString({ limit: options.limit })}`, aiDuplicatesSchema, options.signal),
      detectClaims: (slug: string, signal?: AbortSignal): Promise<ApiAiClaimsDetect> =>
        get(`articles/${pathSegment(slug)}/ai/claims-detect`, aiClaimsDetectSchema, signal),
      assistant: (slug: string, question: string, signal?: AbortSignal): Promise<ApiAiAssistant> =>
        get(`articles/${pathSegment(slug)}/ai/assistant${queryString({ q: question })}`, aiAssistantSchema, signal),
      citationSuggestions: (slug: string, options: { text?: string; limit?: number; signal?: AbortSignal } = {}): Promise<ApiAiCitations> =>
        get(`articles/${pathSegment(slug)}/ai/citation-suggestions${queryString({ text: options.text, limit: options.limit })}`, aiCitationsSchema, options.signal),
    },
    certificates: {
      forRevision: (slug: string, revisionId: string, signal?: AbortSignal) =>
        get(`articles/${pathSegment(slug)}/revisions/${pathSegment(revisionId)}/certificate`, certificateResponseSchema, signal),
      get: (certificateId: string, signal?: AbortSignal) =>
        get(`certificates/${pathSegment(certificateId)}`, certificateResponseSchema, signal),
      verify: (certificate: unknown, signal?: AbortSignal) =>
        post('certificates/verify', certificateVerifyResponseSchema, { certificate }, signal),
    },
    search: {
      query: (query: string, options: ApiListQuery & { type?: 'all' | 'articles' | 'topics' | 'contributors'; mode?: 'lexical' | 'semantic' } = {}, signal?: AbortSignal): Promise<{ query: string; items: ApiSearchHit[]; nextCursor?: string | null; total?: number | null; mode?: string; model?: string }> => get(`search${queryString({ q: query, type: options.type, mode: options.mode, cursor: options.cursor, limit: options.limit })}`, searchResponseSchema, signal),
    },
    topics: {
      list: (query: ApiListQuery & { query?: string } = {}, signal?: AbortSignal): Promise<ApiPage<ApiTopic>> => get(`topics${queryString({ q: query.query, cursor: query.cursor, limit: query.limit })}`, topicPageSchema, signal),
      async get(slug: string, signal?: AbortSignal): Promise<{ topic: ApiTopic; relatedTopics?: ApiTopic[] } | undefined> {
        try { return await get(`topics/${pathSegment(slug)}`, topicDetailSchema, signal) }
        catch (error) { if (isNotFound(error)) return undefined; throw error }
      },
      articles: (slug: string, query: ApiListQuery & { sort?: ApiArticleQuery['sort'] } = {}, signal?: AbortSignal): Promise<ApiPage<ApiArticleSummary>> => get(`topics/${pathSegment(slug)}/articles${queryString({ sort: query.sort, cursor: query.cursor, limit: query.limit })}`, articlePageSchema, signal),
    },
    contributors: {
      list: (query: ApiListQuery & { query?: string; sort?: 'articles' | 'revisions' | 'contributions' | 'recent' | 'verified' | 'reputation' | 'discussion' | 'approvalsGiven' | 'reviewsReceived' | 'reviewsGiven' } = {}, signal?: AbortSignal): Promise<ApiPage<ApiContributor>> => get(`contributors${queryString({ q: query.query, sort: query.sort, cursor: query.cursor, limit: query.limit })}`, contributorPageSchema, signal),
      async get(username: string, signal?: AbortSignal): Promise<{ contributor: ApiContributor; recentArticles?: ApiArticleSummary[] } | undefined> {
        try { return await get(`contributors/${pathSegment(username)}`, contributorDetailSchema, signal) }
        catch (error) { if (isNotFound(error)) return undefined; throw error }
      },
      byWallet: (address: string, signal?: AbortSignal): Promise<{ contributor: ApiContributor; recentArticles?: ApiArticleSummary[] }> => get(`contributors/by-wallet/${pathSegment(address)}`, contributorDetailSchema, signal),
      articles: (username: string, query: ApiListQuery = {}, signal?: AbortSignal): Promise<ApiPage<ApiArticleSummary>> => get(`contributors/${pathSegment(username)}/articles${queryString(query)}`, articlePageSchema, signal),
      activity: (username: string, query: ApiListQuery = {}, signal?: AbortSignal): Promise<ApiPage<ApiActivityEvent>> => get(`contributors/${pathSegment(username)}/activity${queryString(query)}`, activityPageSchema, signal),
      expertise: (username: string, signal?: AbortSignal) => get(`contributors/${pathSegment(username)}/expertise`, contributorExpertiseSchema, signal),
    },
    shared: {
      bookmarkCollection: (token: string, signal?: AbortSignal) =>
        get(`shared/bookmark-collections/${pathSegment(token)}`, sharedBookmarkCollectionSchema, signal),
    },
    revisions: {
      list: (slug: string, query: ApiListQuery = {}, signal?: AbortSignal): Promise<ApiPage<ApiRevision>> => get(`articles/${pathSegment(slug)}/revisions${queryString(query)}`, revisionPageSchema, signal),
      async get(slug: string, revisionId: string, signal?: AbortSignal): Promise<ApiRevisionDetail | undefined> {
        try { return (await get(`articles/${pathSegment(slug)}/revisions/${pathSegment(revisionId)}`, revisionDetailResponseSchema, signal)).revision }
        catch (error) { if (isNotFound(error)) return undefined; throw error }
      },
      compare: (slug: string, fromRevisionId: string, toRevisionId: string, signal?: AbortSignal) => get(`articles/${pathSegment(slug)}/revisions/compare${queryString({ fromRevisionId, toRevisionId })}`, revisionComparisonSchema, signal),
    },
    knowledgeGraph: {
      get: (options: { article?: string; depth?: number; limit?: number; entities?: boolean } = {}, signal?: AbortSignal): Promise<ApiKnowledgeGraph> =>
        get(`knowledge-graph${queryString({ article: options.article, depth: options.depth, limit: options.limit, entities: options.entities ? 'true' : undefined })}`, knowledgeGraphSchema, signal),
    },
    communities: {
      list: (query: ApiListQuery = {}, signal?: AbortSignal): Promise<ApiPage<ApiCommunity>> =>
        get(`communities${queryString(query)}`, communityPageSchema, signal),
      async get(slug: string, signal?: AbortSignal) {
        try { return await get(`communities/${pathSegment(slug)}`, communityDetailResponseSchema, signal) }
        catch (error) { if (isNotFound(error)) return undefined; throw error }
      },
      articles: (slug: string, query: ApiListQuery = {}, signal?: AbortSignal): Promise<ApiPage<ApiCommunityArticle>> =>
        get(`communities/${pathSegment(slug)}/articles${queryString(query)}`, communityArticlesResponseSchema, signal),
      members: (slug: string, signal?: AbortSignal): Promise<{ items: ApiCommunityMember[] }> =>
        get(`communities/${pathSegment(slug)}/members`, communityMembersResponseSchema, signal),
    },
    learningPaths: {
      list: (query: ApiListQuery = {}, signal?: AbortSignal): Promise<ApiPage<ApiLearningPath>> =>
        get(`learning-paths${queryString(query)}`, learningPathPageSchema, signal),
      async get(slug: string, signal?: AbortSignal) {
        try { return await get(`learning-paths/${pathSegment(slug)}`, learningPathResponseSchema, signal) }
        catch (error) { if (isNotFound(error)) return undefined; throw error }
      },
    },
    governance: {
      proposals: (query: ApiListQuery & { status?: string } = {}, signal?: AbortSignal): Promise<ApiPage<ApiGovernanceProposal>> =>
        get(`governance/proposals${queryString({ status: query.status, cursor: query.cursor, limit: query.limit })}`, governanceProposalPageSchema, signal),
      async proposal(id: string, signal?: AbortSignal) {
        try { return await get(`governance/proposals/${pathSegment(id)}`, governanceProposalResponseSchema, signal) }
        catch (error) { if (isNotFound(error)) return undefined; throw error }
      },
    },
    activity: {
      list: (query: ApiListQuery & { type?: ApiActivityEvent['type']; actor?: string; articleSlug?: string } = {}, signal?: AbortSignal): Promise<ApiPage<ApiActivityEvent>> => get(`activity${queryString(query)}`, activityPageSchema, signal),
    },
    publications: {
      prepare: (input: z.input<typeof preparePublicationRequestSchema>, signal?: AbortSignal) => post('publications/prepare', preparedPublicationSchema, input, signal),
      submit: (publicationId: string, input: z.input<typeof submitPublicationRequestSchema>, signal?: AbortSignal) => post(`publications/${pathSegment(publicationId)}/submission`, publicationStatusResponseSchema, input, signal),
      status: (publicationId: string, signal?: AbortSignal) => get(`publications/${pathSegment(publicationId)}`, publicationStatusResponseSchema, signal),
    },
    me: {
      current: async (signal?: AbortSignal) => (await get('me', currentUserResponseSchema, signal)).user,
      contributions: (query: ApiListQuery = {}, signal?: AbortSignal) => get(`me/contributions${queryString(query)}`, contributionPageSchema, signal),
      notifications: (query: ApiListQuery & { unreadOnly?: boolean } = {}, signal?: AbortSignal): Promise<ApiPage<ApiNotification>> => get(`me/notifications${queryString({ unreadOnly: query.unreadOnly, cursor: query.cursor, limit: query.limit })}`, notificationPageSchema, signal),
      markNotificationRead: (notificationId: string, read = true, signal?: AbortSignal) => patch(`me/notifications/${pathSegment(notificationId)}`, notificationResponseSchema, { read }, signal),
      markAllNotificationsRead: async (signal?: AbortSignal) => {
        const schema = z.object({ updatedCount: z.number().int().nonnegative() }).strict()
        return post('me/notifications/read-all', schema, undefined, signal)
      },
      linkContributor: (input: { username: string; claimToken: string }, signal?: AbortSignal) =>
        post('me/contributor-link', contributorLinkResponseSchema, input, signal),
      createContributor: (input: { username: string; name: string; bio?: string }, signal?: AbortSignal) =>
        post('me/contributor', contributorLinkResponseSchema, input, signal),
      profile: async (signal?: AbortSignal) => (await get('me/profile', profileResponseSchema, signal)).contributor ?? null,
      updateProfile: (input: { name: string; bio: string }, signal?: AbortSignal) =>
        patch('me/profile', profileUpdateResponseSchema, input, signal),
      drafts: (signal?: AbortSignal) => get('me/drafts', accountDraftListSchema, signal),
      saveDraft: (draftId: string, body: Record<string, unknown>, signal?: AbortSignal) =>
        put(`me/drafts/${pathSegment(draftId)}`, accountDraftResponseSchema, body, signal),
      deleteDraft: (draftId: string, signal?: AbortSignal) =>
        del(`me/drafts/${pathSegment(draftId)}`, accountDraftDeleteSchema, signal),
      bookmarks: (signal?: AbortSignal) => get('me/bookmarks', bookmarkListSchema, signal),
      exportBookmarks: (options: { collectionId?: string; signal?: AbortSignal } = {}) =>
        get(`me/bookmarks/export${queryString({ collectionId: options.collectionId })}`, bookmarkExportSchema, options.signal),
      apiKeys: (signal?: AbortSignal) => get('me/api-keys', apiKeyListResponseSchema, signal),
      createApiKey: (input: { name: string; scopes?: string[]; rateLimitPerMinute?: number; expiresAt?: string }, signal?: AbortSignal) =>
        post('me/api-keys', apiKeyCreateResponseSchema, input, signal),
      revokeApiKey: (id: string, signal?: AbortSignal) =>
        del(`me/api-keys/${pathSegment(id)}`, apiKeyRevokeResponseSchema, signal),
      addBookmark: (articleSlug: string, options: { collectionId?: string; signal?: AbortSignal } = {}) =>
        put('me/bookmarks', bookmarkResponseSchema, { articleSlug, collectionId: options.collectionId }, options.signal),
      updateBookmark: (articleSlug: string, input: { collectionId?: string | null; read?: boolean; progress?: number }, signal?: AbortSignal) =>
        patch(`me/bookmarks/${pathSegment(articleSlug)}`, bookmarkUpdateResponseSchema, input, signal),
      removeBookmark: (articleSlug: string, signal?: AbortSignal) =>
        del(`me/bookmarks/${pathSegment(articleSlug)}`, bookmarkResponseSchema, signal),
      bookmarkCollections: (signal?: AbortSignal) => get('me/bookmark-collections', bookmarkCollectionListSchema, signal),
      createBookmarkCollection: (input: { name: string; description?: string; shared?: boolean }, signal?: AbortSignal) =>
        post('me/bookmark-collections', bookmarkCollectionResponseSchema, input, signal),
      updateBookmarkCollection: (collectionId: string, input: { name?: string; description?: string; shared?: boolean }, signal?: AbortSignal) =>
        patch(`me/bookmark-collections/${pathSegment(collectionId)}`, bookmarkCollectionResponseSchema, input, signal),
      deleteBookmarkCollection: (collectionId: string, signal?: AbortSignal) =>
        del(`me/bookmark-collections/${pathSegment(collectionId)}`, z.object({ deleted: z.boolean() }).strict(), signal),
      topicFollows: (signal?: AbortSignal) => get('me/followed-topics', topicFollowListSchema, signal),
      followTopic: (topicSlug: string, following: boolean, signal?: AbortSignal) =>
        put(`me/followed-topics/${pathSegment(topicSlug)}`, topicFollowResponseSchema, { following }, signal),
      checkDraftReferences: (draftId: string, signal?: AbortSignal) =>
        post(`me/drafts/${pathSegment(draftId)}/check-references`, draftReferenceCheckSchema, {}, signal),
      recheckArticleSources: (slug: string, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/sources/recheck`, articleRecheckResponseSchema, {}, signal),
      preferences: async (signal?: AbortSignal) => get('me/preferences', preferencesSchema, signal),
      setPreferences: (input: { theme: 'light' | 'dark' | 'system'; notifyArticleUpdates?: boolean; notifyReviewActivity?: boolean; notifyDiscussionReplies?: boolean; notifyFollowedTopics?: boolean; notifySourceHealth?: boolean; notifyDigest?: boolean }, signal?: AbortSignal) =>
        put('me/preferences', preferencesSchema, input, signal),
      reviewRequests: (signal?: AbortSignal): Promise<{ items: ApiReviewRequest[] }> => get('me/review-requests', z.object({ items: z.array(reviewRequestSchema) }).strict(), signal),
      requestReview: (slug: string, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/review-requests`, reviewRequestResponseSchema, {}, signal),
      submitReview: (requestId: string, input: { verdict: string; summary: string }, signal?: AbortSignal) =>
        post(`me/review-requests/${pathSegment(requestId)}/reviews`, reviewSubmitResponseSchema, input, signal),
      createDiscussion: (slug: string, input: { body: string; parentId?: string; revisionId?: string }, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/discussions`, discussionResponseSchema, input, signal),
      deleteDiscussion: (discussionId: string, signal?: AbortSignal) =>
        del(`me/discussions/${pathSegment(discussionId)}`, discussionDeleteResponseSchema, signal),
      reportDiscussion: (discussionId: string, input: { reason: string; details?: string }, signal?: AbortSignal) =>
        post(`me/discussions/${pathSegment(discussionId)}/reports`, discussionReportResponseSchema, input, signal),
      articleRelations: (slug: string, signal?: AbortSignal): Promise<{ items: ApiArticleRelation[] }> =>
        get(`me/articles/${pathSegment(slug)}/relations`, articleRelationsResponseSchema, signal),
      proposeRelation: (slug: string, input: { targetSlug: string; relationType: string }, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/relations`, relationResponseSchema, input, signal),
      decideRelation: (relationId: string, status: 'accepted' | 'rejected', signal?: AbortSignal) =>
        patch(`me/relations/${pathSegment(relationId)}`, relationResponseSchema, { status }, signal),
      moderationReports: (query: { status?: string; limit?: number } = {}, signal?: AbortSignal): Promise<{ items: ApiModerationReport[] }> =>
        get(`me/moderation/reports${queryString({ status: query.status, limit: query.limit })}`, moderationReportListResponseSchema, signal),
      moderateDiscussion: (discussionId: string, input: { action: 'hide' | 'restore'; reportId?: string }, signal?: AbortSignal) =>
        post(`me/discussions/${pathSegment(discussionId)}/moderation`, moderationActionResponseSchema, input, signal),
      resolveDiscussionReport: (reportId: string, input: { note?: string } = {}, signal?: AbortSignal) =>
        post(`me/discussion-reports/${pathSegment(reportId)}/resolve`, reportTransitionResponseSchema, input, signal),
      dismissDiscussionReport: (reportId: string, input: { note?: string } = {}, signal?: AbortSignal) =>
        post(`me/discussion-reports/${pathSegment(reportId)}/dismiss`, reportTransitionResponseSchema, input, signal),
      proposals: (signal?: AbortSignal): Promise<{ items: ApiEditProposal[] }> =>
        get('me/proposals', proposalListResponseSchema, signal),
      proposalReviews: (signal?: AbortSignal): Promise<{ items: ApiEditProposal[] }> =>
        get('me/proposal-reviews', proposalListResponseSchema, signal),
      createProposal: (slug: string, input: Record<string, unknown>, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/proposals`, proposalResponseSchema, input, signal),
      submitProposalReview: (proposalId: string, input: { verdict: string; body?: string; accuracyOk?: boolean; sourcesOk?: boolean; qualityOk?: boolean }, signal?: AbortSignal) =>
        post(`me/proposals/${pathSegment(proposalId)}/reviews`, proposalResponseSchema, input, signal),
      withdrawProposal: (proposalId: string, signal?: AbortSignal) =>
        post(`me/proposals/${pathSegment(proposalId)}/withdraw`, proposalResponseSchema, {}, signal),
      mergeProposal: (proposalId: string, input: { idempotencyKey: string; walletAddress?: string; revisionSummary?: string }, signal?: AbortSignal) =>
        post(`me/proposals/${pathSegment(proposalId)}/merge`, preparedPublicationSchema, input, signal),
      collaborations: (signal?: AbortSignal): Promise<{ items: ApiCollaborationWorkspace[] }> =>
        get('me/collaborations', collaborationListResponseSchema, signal),
      collaboration: (id: string, signal?: AbortSignal) =>
        get(`me/collaborations/${pathSegment(id)}`, collaborationWorkspaceResponseSchema, signal),
      createCollaboration: (slug: string, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/collaborations`, collaborationWorkspaceResponseSchema, {}, signal),
      saveCollaboration: (id: string, input: Record<string, unknown>, signal?: AbortSignal) =>
        patch(`me/collaborations/${pathSegment(id)}`, collaborationWorkspaceResponseSchema, input, signal),
      inviteCollaborator: (id: string, input: { username?: string; contributorId?: string }, signal?: AbortSignal) =>
        post(`me/collaborations/${pathSegment(id)}/invitations`, collaborationMemberResponseSchema, input, signal),
      joinCollaboration: (id: string, signal?: AbortSignal) =>
        post(`me/collaborations/${pathSegment(id)}/join`, collaborationWorkspaceResponseSchema, {}, signal),
      removeCollaborator: (id: string, contributorId: string, signal?: AbortSignal) =>
        del(`me/collaborations/${pathSegment(id)}/members/${pathSegment(contributorId)}`, collaborationWorkspaceResponseSchema, signal),
      collaborationSnapshots: (id: string, signal?: AbortSignal) =>
        get(`me/collaborations/${pathSegment(id)}/snapshots`, collaborationSnapshotsResponseSchema, signal),
      compareCollaborationSnapshots: (id: string, fromVersion: number, toVersion: number, signal?: AbortSignal) =>
        get(`me/collaborations/${pathSegment(id)}/snapshots${queryString({ from: fromVersion, to: toVersion })}`, collaborationCompareResponseSchema, signal),
      submitCollaboration: (id: string, input: { rationale?: string } = {}, signal?: AbortSignal) =>
        post(`me/collaborations/${pathSegment(id)}/submit`, collaborationSubmitResponseSchema, input, signal),
      closeCollaboration: (id: string, signal?: AbortSignal) =>
        post(`me/collaborations/${pathSegment(id)}/close`, collaborationWorkspaceResponseSchema, {}, signal),
      disputes: (signal?: AbortSignal): Promise<{ items: ApiClaimDispute[] }> =>
        get('me/disputes', disputeListResponseSchema, signal),
      reportDispute: (slug: string, input: { claimText: string; reason: string; evidenceUrls?: string[]; revisionId?: string }, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/disputes`, disputeResponseSchema, input, signal),
      withdrawDispute: (disputeId: string, signal?: AbortSignal) =>
        post(`me/disputes/${pathSegment(disputeId)}/withdraw`, disputeResponseSchema, {}, signal),
      resolveDispute: (disputeId: string, input: { status: 'accepted' | 'rejected'; resolutionNote?: string; correctionProposalId?: string }, signal?: AbortSignal) =>
        post(`me/disputes/${pathSegment(disputeId)}/resolve`, disputeResponseSchema, input, signal),
      retractArticle: (slug: string, input: { reason: string; revisionId?: string }, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/retractions`, retractionResponseSchema, input, signal),
      withdrawRetraction: (retractionId: string, signal?: AbortSignal) =>
        post(`me/retractions/${pathSegment(retractionId)}/withdraw`, z.object({ ok: z.boolean() }).strict(), signal),
      communities: (signal?: AbortSignal): Promise<{ items: ApiCommunity[] }> =>
        get('me/communities', z.object({ items: z.array(communitySchema) }).strict(), signal),
      createCommunity: (input: { name: string; slug?: string; description?: string; topic?: string }, signal?: AbortSignal) =>
        post('me/communities', communityResponseSchema, input, signal),
      getCommunity: (slugOrId: string, signal?: AbortSignal) =>
        get(`me/communities/${pathSegment(slugOrId)}`, communityDetailResponseSchema, signal),
      joinCommunity: (slugOrId: string, signal?: AbortSignal) =>
        post(`me/communities/${pathSegment(slugOrId)}/join`, communityJoinResponseSchema, {}, signal),
      leaveCommunity: (slugOrId: string, signal?: AbortSignal) =>
        post(`me/communities/${pathSegment(slugOrId)}/leave`, communityGenericResponseSchema, {}, signal),
      communityReviewQueue: (slugOrId: string, signal?: AbortSignal): Promise<{ items: ApiCommunityArticle[] }> =>
        get(`me/communities/${pathSegment(slugOrId)}/review-queue`, communityArticlesResponseSchema, signal),
      communityMembers: (slugOrId: string, signal?: AbortSignal): Promise<{ items: ApiCommunityMember[] }> =>
        get(`me/communities/${pathSegment(slugOrId)}/members`, communityMembersResponseSchema, signal),
      setCommunityMemberRole: (slugOrId: string, memberRef: string, role: 'member' | 'steward', signal?: AbortSignal) =>
        patch(`me/communities/${pathSegment(slugOrId)}/members/${pathSegment(memberRef)}`, communityGenericResponseSchema, { role }, signal),
      removeCommunityMember: (slugOrId: string, memberRef: string, signal?: AbortSignal) =>
        del(`me/communities/${pathSegment(slugOrId)}/members/${pathSegment(memberRef)}`, communityGenericResponseSchema, signal),
      addCommunityArticle: (slugOrId: string, articleSlug: string, signal?: AbortSignal) =>
        post(`me/communities/${pathSegment(slugOrId)}/articles`, communityItemResponseSchema, { articleSlug }, signal),
      removeCommunityArticle: (slugOrId: string, articleSlug: string, signal?: AbortSignal) =>
        del(`me/communities/${pathSegment(slugOrId)}/articles/${pathSegment(articleSlug)}`, communityGenericResponseSchema, signal),
      flagCommunityArticle: (slugOrId: string, articleSlug: string, signal?: AbortSignal) =>
        post(`me/communities/${pathSegment(slugOrId)}/articles/${pathSegment(articleSlug)}/review-flag`, communityItemResponseSchema, {}, signal),
      reviewCommunityArticle: (slugOrId: string, articleSlug: string, input: { note?: string } = {}, signal?: AbortSignal) =>
        post(`me/communities/${pathSegment(slugOrId)}/articles/${pathSegment(articleSlug)}/review`, communityItemResponseSchema, input, signal),
      learningPaths: (signal?: AbortSignal): Promise<{ items: ApiLearningPath[] }> =>
        get('me/learning-paths', z.object({ items: z.array(learningPathSchema) }).strict(), signal),
      createLearningPath: (input: { title: string; slug?: string; description?: string }, signal?: AbortSignal) =>
        post('me/learning-paths', learningPathResponseSchema, input, signal),
      getLearningPath: (slugOrId: string, signal?: AbortSignal) =>
        get(`me/learning-paths/${pathSegment(slugOrId)}`, learningPathResponseSchema, signal),
      updateLearningPath: (slugOrId: string, input: { title?: string; description?: string; status?: 'draft' | 'published' | 'archived' }, signal?: AbortSignal) =>
        patch(`me/learning-paths/${pathSegment(slugOrId)}`, learningPathResponseSchema, input, signal),
      addLearningPathItem: (slugOrId: string, input: { articleSlug: string; note?: string; position?: number }, signal?: AbortSignal) =>
        post(`me/learning-paths/${pathSegment(slugOrId)}/items`, learningPathResponseSchema, input, signal),
      reorderLearningPathItems: (slugOrId: string, articleSlugs: string[], signal?: AbortSignal) =>
        patch(`me/learning-paths/${pathSegment(slugOrId)}/items`, learningPathResponseSchema, { articleSlugs }, signal),
      removeLearningPathItem: (slugOrId: string, articleSlug: string, signal?: AbortSignal) =>
        del(`me/learning-paths/${pathSegment(slugOrId)}/items/${pathSegment(articleSlug)}`, learningPathResponseSchema, signal),
      completeLearningPathItem: (slugOrId: string, articleSlug: string, completed = true, signal?: AbortSignal) =>
        completed
          ? post(`me/learning-paths/${pathSegment(slugOrId)}/progress/${pathSegment(articleSlug)}`, learningPathResponseSchema, {}, signal)
          : del(`me/learning-paths/${pathSegment(slugOrId)}/progress/${pathSegment(articleSlug)}`, learningPathResponseSchema, signal),
      governanceProposals: (signal?: AbortSignal): Promise<{ items: ApiGovernanceProposal[] }> =>
        get('me/governance/proposals', governanceProposalPageSchema, signal),
      createGovernanceProposal: (input: { title: string; body: string; category?: string; closesAt: string; quorum?: number; passThreshold?: number }, signal?: AbortSignal) =>
        post('me/governance/proposals', governanceProposalResponseSchema, input, signal),
      governanceProposal: (id: string, signal?: AbortSignal) =>
        get(`me/governance/proposals/${pathSegment(id)}`, governanceProposalResponseSchema, signal),
      voteGovernanceProposal: (id: string, choice: 'for' | 'against' | 'abstain', signal?: AbortSignal) =>
        post(`me/governance/proposals/${pathSegment(id)}/votes`, governanceProposalResponseSchema, { choice }, signal),
      withdrawGovernanceProposal: (id: string, signal?: AbortSignal) =>
        post(`me/governance/proposals/${pathSegment(id)}/withdraw`, governanceProposalResponseSchema, {}, signal),
      closeGovernanceProposal: (id: string, signal?: AbortSignal) =>
        post(`me/governance/proposals/${pathSegment(id)}/close`, governanceCloseResponseSchema, {}, signal),
      // Watchlists, digest, qualifications.
      follows: (signal?: AbortSignal): Promise<ApiFollows> =>
        get('me/follows', followsResponseSchema, signal),
      followArticle: (articleSlug: string, following: boolean, signal?: AbortSignal) =>
        following
          ? put(`me/follows/articles/${pathSegment(articleSlug)}`, followToggleResponseSchema, {}, signal)
          : del(`me/follows/articles/${pathSegment(articleSlug)}`, followToggleResponseSchema, signal),
      followContributor: (contributorRef: string, following: boolean, signal?: AbortSignal) =>
        following
          ? put(`me/follows/contributors/${pathSegment(contributorRef)}`, followToggleResponseSchema, {}, signal)
          : del(`me/follows/contributors/${pathSegment(contributorRef)}`, followToggleResponseSchema, signal),
      digest: (options: { send?: boolean; signal?: AbortSignal } = {}): Promise<ApiDigest> =>
        options.send
          ? post('me/digest', digestResponseSchema, { send: true }, options.signal)
          : get('me/digest', digestResponseSchema, options.signal),
      qualifications: (signal?: AbortSignal): Promise<ApiQualifications> =>
        get('me/reviewer-qualifications', qualificationsResponseSchema, signal),
      pendingQualifications: (signal?: AbortSignal): Promise<ApiQualifications> =>
        get('me/reviewer-qualifications/pending', qualificationsResponseSchema, signal),
      topicQualifications: (topicRef: string, signal?: AbortSignal): Promise<ApiTopicQualifications> =>
        get(`me/reviewer-qualifications/topics/${pathSegment(topicRef)}`, topicQualificationsResponseSchema, signal),
      revokeAllQualifications: (contributorRef: string, input: { reason?: string } = {}, signal?: AbortSignal): Promise<ApiRevokeAllQualifications> =>
        post(`me/reviewer-qualifications/${pathSegment(contributorRef)}/revoke-all`, revokeAllQualificationsResponseSchema, input, signal),
      requestQualification: (input: { topic: string; note?: string }, signal?: AbortSignal) =>
        post('me/reviewer-qualifications', qualificationActionResponseSchema, input, signal),
      decideQualification: (contributorRef: string, input: { topic: string; status: 'approved' | 'rejected' | 'revoked'; reason?: string }, signal?: AbortSignal) =>
        post(`me/reviewer-qualifications/decisions/${pathSegment(contributorRef)}`, qualificationActionResponseSchema, input, signal),
      qualificationHistory: (signal?: AbortSignal) =>
        get('me/reviewer-qualifications/history', qualificationHistoryResponseSchema, signal),
      // Claims.
      claims: (signal?: AbortSignal): Promise<{ items: ApiArticleClaim[] }> =>
        get('me/claims', claimListResponseSchema, signal),
      createClaim: (slug: string, input: { claimText: string; revisionId?: string; revisionNumber?: number; referenceIndex?: number; evidenceUrls?: string[] }, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/claims`, claimResponseSchema, input, signal),
      deleteClaim: (claimId: string, signal?: AbortSignal) =>
        del(`me/claims/${pathSegment(claimId)}`, claimDeleteResponseSchema, signal),
      decideClaim: (claimId: string, input: { status: 'active' | 'verified' | 'disputed' | 'retracted'; reason: string; evidenceUrls?: string[] }, signal?: AbortSignal): Promise<ApiClaimDecision> =>
        post(`me/claims/${pathSegment(claimId)}/decide`, claimDecisionResponseSchema, input, signal),
      assessClaimSource: (claimId: string, input: { claimSourceId: string; verdict: string; rationale?: string }, signal?: AbortSignal) =>
        post(`me/claims/${pathSegment(claimId)}/source-assessments`, claimAssessmentResponseSchema, input, signal),
      // Knowledge entities.
      myEntities: (signal?: AbortSignal): Promise<{ items: ApiEntity[] }> =>
        get('me/entities', entityListResponseSchema, signal),
      createEntity: (input: { type: string; name: string; slug?: string; description?: string }, signal?: AbortSignal) =>
        post('me/entities', entityResponseSchema, input, signal),
      updateEntity: (entitySlug: string, input: { name?: string; description?: string }, signal?: AbortSignal) =>
        patch(`me/entities/${pathSegment(entitySlug)}`, entityResponseSchema, input, signal),
      proposeEntityRelation: (input: { source: string; target: string; relationType: string }, signal?: AbortSignal) =>
        post('me/entity-relations', entityRelationResponseSchema, input, signal),
      decideEntityRelation: (relationId: string, status: 'accepted' | 'rejected', signal?: AbortSignal) =>
        post(`me/entity-relations/${pathSegment(relationId)}/decide`, entityRelationResponseSchema, { status }, signal),
      articleEntities: (slug: string, signal?: AbortSignal): Promise<{ items: ApiEntityLink[] }> =>
        get(`me/articles/${pathSegment(slug)}/entities`, articleEntitiesResponseSchema, signal),
      linkArticleEntity: (slug: string, input: { entity: string; role?: string }, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/entities`, entityLinkResponseSchema, input, signal),
      unlinkArticleEntity: (slug: string, input: { entity: string }, signal?: AbortSignal) =>
        delBody(`me/articles/${pathSegment(slug)}/entities`, entityLinkResponseSchema, input, signal),
      // Translations.
      linkTranslation: (slug: string, input: { translationSlug: string; language?: string }, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/translations`, translationLinkResponseSchema, input, signal),
      unlinkTranslation: (slug: string, input: { translationSlug: string }, signal?: AbortSignal) =>
        delBody(`me/articles/${pathSegment(slug)}/translations`, translationLinkResponseSchema, input, signal),
      setArticleLanguage: (slug: string, language: string, signal?: AbortSignal) =>
        put(`me/articles/${pathSegment(slug)}/language`, articleLanguageResponseSchema, { language }, signal),
      // Archive.
      archiveArticle: (slug: string, input: { revisionId?: string; revisionNumber?: number; all?: boolean } = {}, signal?: AbortSignal) =>
        post(`me/articles/${pathSegment(slug)}/archive`, archiveActionResponseSchema, input, signal),
      // AI assists on drafts.
      draftCitationSuggestions: (draftId: string, text: string, signal?: AbortSignal): Promise<ApiAiCitations> =>
        post(`me/drafts/${pathSegment(draftId)}/citation-suggestions`, aiCitationsSchema, { text }, signal),
      // AI proposals: model-assisted draft operations stored for human review.
      draftAiProposal: (draftId: string, input: { kind: string; targetLanguage?: string; selection?: string; text?: string }, signal?: AbortSignal): Promise<{ proposal: ApiAiProposal; provider?: unknown }> =>
        post(`me/drafts/${pathSegment(draftId)}/ai/${pathSegment(input.kind)}`, aiProposalResponseSchema, input, signal),
      myAiProposals: (options: { articleSlug?: string; limit?: number; signal?: AbortSignal } = {}): Promise<{ items: ApiAiProposal[] }> =>
        get(`me/ai-proposals${queryString({ article: options.articleSlug, limit: options.limit })}`, aiProposalListResponseSchema, options.signal),
      articleAiProposal: (slug: string, input: { kind: string; question?: string; targetLanguage?: string }, signal?: AbortSignal): Promise<{ proposal: ApiAiProposal; provider?: unknown }> =>
        post(`me/articles/${pathSegment(slug)}/ai/${pathSegment(input.kind)}`, aiProposalResponseSchema, input, signal),
      // Model-assisted topic-gap analysis stored as a reviewable proposal.
      knowledgeGapAnalysis: (input: { topic?: string; articleSlug?: string }, signal?: AbortSignal): Promise<{ proposal: ApiAiProposal; provider?: unknown }> =>
        post('me/knowledge-gaps', aiProposalResponseSchema, input, signal),
      decideAiProposal: (proposalId: string, input: { decision: 'accept' | 'reject' | 'withdraw' | 'apply'; reason?: string }, signal?: AbortSignal) =>
        post(`me/ai-proposals/${pathSegment(proposalId)}/decision`, aiProposalResponseSchema, input, signal),
    },
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === 404
}
