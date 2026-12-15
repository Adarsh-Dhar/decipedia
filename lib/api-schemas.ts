import { z } from 'zod'
import { appConfig } from '@/lib/app-config'

function parseUrl(value: string) {
  try { return new URL(value) } catch { return null }
}

const httpUrl = z.url({ protocol: /^https?$/, error: 'URL must be a valid HTTP or HTTPS URL.' })
// References may be http(s) URLs or scholarly identifiers (DOI/ISBN) in the
// forms the backend checker resolves: `doi:`, bare `10.x/`, `doi.org/`,
// `isbn:` and `isbn.org/` forms. Keep in sync with extractReferenceIdentifier
// in backend/src/services/reference-checker.mjs.
const referenceValue = z.string().trim().min(1).refine((value) => {
  if (/^https?:\/\//i.test(value)) return httpUrl.safeParse(value).success
  return /^(?:(?:doi:\s*)?10\.\d{4,9}\/\S+|(?:dx\.)?doi\.org\/10\.\d{4,9}\/\S+|isbn:\s*\S+|(?:www\.)?isbn\.org\/(?:isbn\/)?\S+)$/i.test(value)
}, 'References must be HTTP(S) URLs or DOI/ISBN identifiers.')
const nullableString = z.string().nullable().optional()
const nullableUrl = httpUrl.nullable().optional()
const allowedTransactionUrl = z.url({ protocol: /^https$/, error: 'Transaction URL must be a valid HTTPS URL.' }).refine((value) => {
  const url = parseUrl(value)
  if (!url) return false
  return appConfig.transactionDomains.some((domain) => {
    const normalized = domain.toLowerCase().replace(/^\.+|\.+$/g, '')
    if (!normalized) return false
    const host = url.hostname.toLowerCase()
    return host === normalized || host.endsWith(`.${normalized}`)
  })
}, 'Transaction URL must use HTTPS on a configured transaction domain.')
const pageFields = {
  nextCursor: nullableString,
  total: z.number().int().nonnegative().nullable().optional(),
}

export const verificationStatusSchema = z.enum(['unverified', 'pending', 'verified', 'failed'])
export const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  version: z.string(),
  timestamp: z.string().datetime({ offset: true }),
}).strict()

export const articleSummarySchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  summary: z.string(),
  topic: z.string(),
  topicSlug: nullableString,
  tags: z.array(z.string()),
  author: z.string(),
  authorUsername: nullableString,
  language: z.string().optional(),
  updatedAt: z.string().datetime({ offset: true }),
  readingTime: z.number().int().positive(),
  revisions: z.number().int().positive(),
  verificationStatus: verificationStatusSchema,
  contentHash: nullableString,
}).strict()

export const forkOriginSchema = z.object({
  sourceArticleId: z.string(),
  sourceSlug: z.string(),
  sourceRevisionId: z.string(),
  sourceRevisionNumber: z.number().int().positive().nullable().optional(),
  sourceContentHash: z.string(),
  forkedAt: z.string().datetime({ offset: true }).nullable().optional(),
  forkedBy: z.object({ username: z.string(), name: z.string() }).strict().nullable().optional(),
}).strict()
export const articleSchema = z.object({
  ...articleSummarySchema.shape,
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  content: z.string(),
  references: z.array(referenceValue),
  transactionHash: nullableString,
  fork: forkOriginSchema.nullable().optional(),
}).strict()

export const articlePageSchema = z.object({ items: z.array(articleSummarySchema), ...pageFields }).strict()
export const articleDetailSchema = z.object({ article: articleSchema }).strict()
export const articleForkSchema = z.object({
  article: articleSummarySchema,
  forkedAt: z.string().datetime({ offset: true }).nullable().optional(),
  forkedBy: z.object({ username: z.string(), name: z.string() }).strict().nullable().optional(),
}).strict()
export const articleForksResponseSchema = z.object({ items: z.array(articleForkSchema) }).strict()
export const articleForkSourceResponseSchema = z.object({ source: forkOriginSchema.nullable() }).strict()

export const topicSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  articleCount: z.number().int().nonnegative(),
  icon: nullableString,
}).strict()
export const topicPageSchema = z.object({ items: z.array(topicSchema), ...pageFields }).strict()
export const topicDetailSchema = z.object({ topic: topicSchema, relatedTopics: z.array(topicSchema).optional() }).strict()

export const contributorReputationSchema = z.object({
  verifiedArticles: z.number().int().nonnegative(),
  verifiedRevisions: z.number().int().nonnegative(),
  reviewsReceived: z.number().int().nonnegative(),
  approvalsGiven: z.number().int().nonnegative(),
  reviewsGiven: z.number().int().nonnegative(),
  consensusMatches: z.number().int().nonnegative(),
  discussionContributions: z.number().int().nonnegative(),
  score: z.number(),
  scoreBreakdown: z.object({
    verifiedArticles: z.number().int().nonnegative(),
    reviewsReceived: z.number().int().nonnegative(),
    approvalsGiven: z.number().int().nonnegative(),
    discussionContributions: z.number().int().nonnegative(),
    decayHalfLifeDays: z.number().int().positive(),
  }).strict(),
}).strict()
export const contributorSchema = z.object({
  username: z.string(),
  name: z.string(),
  bio: nullableString,
  articles: z.number().int().nonnegative(),
  revisions: z.number().int().nonnegative(),
  reputation: contributorReputationSchema.nullable().optional(),
  avatarUrl: nullableUrl,
  walletAddress: nullableString,
  joinedAt: z.string().datetime({ offset: true }).nullable().optional(),
  websiteUrl: nullableUrl,
}).strict()
export const contributorPageSchema = z.object({ items: z.array(contributorSchema), ...pageFields }).strict()
export const contributorDetailSchema = z.object({ contributor: contributorSchema, recentArticles: z.array(articleSummarySchema).optional() }).strict()
export const contributorLinkResponseSchema = z.object({ contributor: contributorSchema }).strict()

export const searchHitSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('article'), article: articleSummarySchema, similarity: z.number().min(0).max(1).optional(), score: z.number().min(0).max(1).optional() }).strict(),
  z.object({ type: z.literal('topic'), topic: topicSchema }).strict(),
  z.object({ type: z.literal('contributor'), contributor: contributorSchema }).strict(),
])
export const searchResponseSchema = z.object({
  query: z.string(),
  items: z.array(searchHitSchema),
  mode: z.enum(['lexical', 'semantic']).optional(),
  model: z.string().optional(),
  ...pageFields,
}).strict()

export const revisionSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string().optional(),
  number: z.number().int().positive(),
  author: z.string(),
  authorUsername: nullableString,
  authorWalletAddress: nullableString.optional(),
  createdAt: z.string().datetime({ offset: true }),
  summary: z.string(),
  contentHash: z.string(),
  previousContentHash: nullableString,
  transactionHash: nullableString,
  verificationStatus: verificationStatusSchema,
})
export const revisionDetailSchema = revisionSchema.extend({
  content: z.string(),
  snapshot: z.object({ title: z.string(), summary: z.string(), topic: z.string(), tags: z.array(z.string()), content: z.string(), references: z.array(referenceValue) }).strict(),
})
export const revisionPageSchema = z.object({ items: z.array(revisionSchema), ...pageFields }).strict()
export const revisionDetailResponseSchema = z.object({ revision: revisionDetailSchema }).strict()
export const revisionComparisonSchema = z.object({ before: revisionDetailSchema, after: revisionDetailSchema }).strict()

export const activityEventSchema = z.object({
  id: z.string(),
  type: z.enum(['article-created', 'article-updated', 'revision-published']),
  actor: z.string(),
  actorUsername: nullableString,
  articleSlug: z.string(),
  createdAt: z.string().datetime({ offset: true }),
  summary: z.string(),
  transactionHash: nullableString,
  verificationStatus: verificationStatusSchema,
}).strict()
export const activityPageSchema = z.object({ items: z.array(activityEventSchema), ...pageFields }).strict()

export const currentUserSchema = z.object({ id: z.string(), username: nullableString, displayName: nullableString, walletAddress: nullableString }).strict()
export const currentUserResponseSchema = z.object({ user: currentUserSchema }).strict()
export const contributionSchema = z.object({ id: z.string(), type: z.enum(['article-created', 'article-updated', 'revision-published']), articleSlug: z.string(), createdAt: z.string().datetime({ offset: true }), summary: z.string(), revisionId: nullableString }).strict()
export const contributionPageSchema = z.object({ items: z.array(contributionSchema), ...pageFields }).strict()
export const notificationSchema = z.object({ id: z.string(), title: z.string(), body: z.string(), createdAt: z.string().datetime({ offset: true }), readAt: z.string().datetime({ offset: true }).nullable().optional(), targetUrl: nullableUrl }).strict()
export const notificationPageSchema = z.object({ items: z.array(notificationSchema), ...pageFields }).strict()
export const notificationResponseSchema = z.object({ notification: notificationSchema }).strict()

export const accountDraftSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  topic: z.string(),
  tags: z.array(z.string()),
  references: z.array(z.string()),
  content: z.string(),
  articleSlug: nullableString,
  savedAt: nullableString,
  updatedAt: nullableString,
}).strict()
export const accountDraftListSchema = z.object({ items: z.array(accountDraftSchema) }).strict()
export const accountDraftResponseSchema = z.object({ draft: accountDraftSchema }).strict()
export const accountDraftDeleteSchema = z.object({ deleted: z.boolean() }).strict()
export const bookmarkArticleSchema = z.object({
  slug: z.string(),
  title: z.string(),
  summary: z.string(),
  topic: z.string(),
  topicSlug: nullableString,
  status: z.string(),
  updatedAt: nullableString,
}).strict()
export const bookmarkItemSchema = z.object({
  articleSlug: z.string(),
  collectionId: nullableString,
  collectionName: nullableString,
  readAt: nullableString,
  progress: z.number().int().min(0).max(100).nullable(),
  savedAt: nullableString,
  article: bookmarkArticleSchema.nullable(),
}).strict()
export const bookmarkListSchema = z.object({ items: z.array(bookmarkItemSchema) }).strict()
export const bookmarkResponseSchema = z.object({ articleSlug: z.string(), saved: z.boolean() }).strict()
export const bookmarkUpdateResponseSchema = z.object({ articleSlug: z.string(), updated: z.boolean() }).strict()
export const bookmarkExportSchema = z.object({
  exportedAt: z.string(),
  items: z.array(bookmarkItemSchema),
}).strict()
export const bookmarkCollectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  shareToken: nullableString,
  shared: z.boolean(),
  articleCount: z.number().int().nonnegative(),
  createdAt: nullableString,
  updatedAt: nullableString,
}).strict()
export const bookmarkCollectionListSchema = z.object({ items: z.array(bookmarkCollectionSchema) }).strict()
export const bookmarkCollectionResponseSchema = z.object({ collection: bookmarkCollectionSchema }).strict()
export const sharedBookmarkCollectionSchema = z.object({
  name: z.string(),
  description: z.string(),
  sharedAt: nullableString,
  items: z.array(bookmarkItemSchema),
}).strict()
export const topicFollowSchema = z.object({
  topicId: z.string(),
  topicSlug: z.string(),
  topicName: z.string(),
  followedAt: nullableString,
}).strict()
export const topicFollowListSchema = z.object({ items: z.array(topicFollowSchema) }).strict()
export const topicFollowResponseSchema = z.object({ topicSlug: z.string(), following: z.boolean() }).strict()
// Source-health enums live here (before first use) and are reused by the
// dedicated source-check schemas further below.
export const sourceStatusSchema = z.enum(['pending', 'reachable', 'redirected', 'broken', 'blocked', 'unauthorized', 'forbidden', 'rate_limited', 'soft_404', 'paywall'])
export const sourceSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  healthy: z.number().int().nonnegative().optional(),
  unhealthy: z.number().int().nonnegative().optional(),
  duplicates: z.number().int().nonnegative().optional(),
}).catchall(z.number().int().nonnegative())
export const draftReferenceCheckSchema = z.object({
  draftId: z.string(),
  items: z.array(z.object({
    url: z.string(),
    status: sourceStatusSchema,
    httpStatus: z.number().int().nullable(),
    finalUrl: z.string().nullable(),
    errorCode: nullableString,
  }).strict()),
  summary: sourceSummarySchema,
}).strict()
export const articleRecheckResponseSchema = z.object({
  articleSlug: z.string(),
  checked: z.number().int().nonnegative(),
  summary: sourceSummarySchema,
}).strict()
export const contributorExpertiseSchema = z.object({
  contributor: z.object({ username: z.string(), name: z.string() }).strict(),
  reputation: z.looseObject({
    eventScore: z.number(),
    eventCount: z.number().int().nonnegative(),
    byType: z.array(z.looseObject({})),
    byTopic: z.array(z.looseObject({})),
  }),
  events: z.array(z.looseObject({})),
  items: z.array(z.object({
    topic: z.string(),
    topicSlug: z.string(),
    articles: z.number().int().nonnegative(),
    revisions: z.number().int().nonnegative(),
    verifiedArticles: z.number().int().nonnegative(),
    reviewsReceived: z.number().int().nonnegative(),
  }).strict()),
}).strict()
export const articleProvenanceSchema = z.looseObject({
  articleSlug: z.string(),
  contentHashVersion: z.string(),
  generatedAt: z.string(),
  revisionCount: z.number().int().nonnegative(),
  chain: z.object({ intact: z.boolean(), firstBreakAtRevision: z.number().int().nullable() }).strict(),
  revisions: z.array(z.looseObject({})),
})

// --- Attribution certificates ----------------------------------------------

export const attributionCertificateSchema = z.looseObject({
  schema: z.literal('decipedia-attribution-v1'),
  certificateId: z.string(),
  article: z.looseObject({ slug: z.string(), title: z.string() }),
  revision: z.looseObject({
    id: z.string(),
    number: z.number().int(),
    contentHash: z.string(),
    transactionHash: nullableString,
  }),
  attributions: z.array(z.looseObject({
    role: z.string(),
    username: z.string(),
    evidence: z.string().optional(),
  })),
  provenance: z.looseObject({
    chainId: nullableString,
    realmPath: nullableString,
    transactionHash: nullableString,
    reviewHash: nullableString,
  }),
  issuedAt: z.string(),
  signature: z.looseObject({
    algorithm: z.string(),
    keyId: z.string(),
    value: z.string(),
  }),
})
export const certificateResponseSchema = z.object({ certificate: attributionCertificateSchema }).strict()
export const certificateVerifyResponseSchema = z.object({
  valid: z.boolean(),
  checks: z.record(z.string(), z.union([z.boolean(), z.null()])),
}).strict()

// --- Developer API keys -----------------------------------------------------

export const apiKeyStatusSchema = z.enum(['active', 'revoked', 'expired'])
export const apiKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  keyPrefix: z.string(),
  scopes: z.array(z.string()),
  rateLimitPerMinute: z.number().int().positive(),
  expiresAt: nullableString,
  createdAt: nullableString,
  lastUsedAt: nullableString,
  revokedAt: nullableString,
  status: apiKeyStatusSchema,
}).strict()
export const apiKeyListResponseSchema = z.object({ items: z.array(apiKeySchema) }).strict()
export const apiKeyCreateResponseSchema = z.object({ apiKey: apiKeySchema, key: z.string() }).strict()
export const apiKeyRevokeResponseSchema = z.object({ id: z.string(), revoked: z.literal(true) }).strict()
export const preferencesSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  notifyArticleUpdates: z.boolean().optional(),
  notifyReviewActivity: z.boolean().optional(),
  notifyDiscussionReplies: z.boolean().optional(),
  notifyFollowedTopics: z.boolean().optional(),
  notifySourceHealth: z.boolean().optional(),
  notifyDigest: z.boolean().optional(),
}).strict()
export const profileResponseSchema = z.object({ contributor: contributorSchema.nullable() }).strict()
export const profileUpdateResponseSchema = z.object({ contributor: contributorSchema }).strict()

// --- Community reviews -----------------------------------------------------

export const reviewVerdictSchema = z.enum(['approved', 'changes_requested', 'rejected'])
export const reviewSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  verdict: reviewVerdictSchema,
  summary: z.string(),
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  reviewer: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
}).strict()
export const reviewRequestSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  revisionId: z.string(),
  revisionNumber: z.number().int().positive().nullable().optional(),
  contentHash: nullableString,
  requester: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
  status: z.enum(['open', 'closed', 'withdrawn']),
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }).nullable().optional(),
  reviews: z.array(reviewSchema),
}).strict()
export const reviewSummarySchema = z.object({
  reviewCount: z.number().int().nonnegative(),
  approved: z.number().int().nonnegative(),
  changesRequested: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
}).strict()
export const articleReviewsResponseSchema = z.object({
  articleSlug: z.string(),
  currentRevisionId: nullableString,
  items: z.array(reviewRequestSchema),
  summary: reviewSummarySchema,
}).strict()
export const reviewRequestResponseSchema = z.object({ request: reviewRequestSchema }).strict()
export const reviewSubmitResponseSchema = z.object({
  review: z.object({
    id: z.string(),
    requestId: z.string(),
    verdict: reviewVerdictSchema,
    summary: z.string(),
  }).strict(),
}).strict()

// --- Source health ---------------------------------------------------------

export const sourceCheckSchema = z.object({
  url: z.string(),
  revisionId: z.string().optional(),
  revisionNumber: z.number().int().positive().nullable().optional(),
  status: sourceStatusSchema,
  httpStatus: z.number().int().nullable(),
  finalUrl: z.string().nullable(),
  checkedAt: z.string().datetime({ offset: true }).nullable(),
  errorCode: nullableString,
  identifierType: z.enum(['doi', 'isbn']).nullable().optional(),
  identifier: nullableString.optional(),
  title: nullableString.optional(),
  publisher: nullableString.optional(),
  publishedDate: nullableString.optional(),
  contentChanged: z.boolean().optional(),
  soft404: z.boolean().optional(),
  paywall: z.boolean().optional(),
}).strict()
export const articleSourcesResponseSchema = z.object({
  articleSlug: z.string(),
  revisionId: z.string().optional(),
  items: z.array(sourceCheckSchema),
  summary: sourceSummarySchema.optional(),
}).strict()
export const articleSourceHistoryResponseSchema = z.object({
  articleSlug: z.string(),
  items: z.array(sourceCheckSchema),
}).strict()

// --- Discussions -----------------------------------------------------------

export const discussionStatusSchema = z.enum(['visible', 'deleted', 'hidden'])
export const discussionSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  revisionId: nullableString,
  parentId: nullableString,
  body: z.string(),
  status: discussionStatusSchema,
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }).nullable().optional(),
  author: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
}).strict()
export const discussionListResponseSchema = z.object({
  items: z.array(discussionSchema),
  articleSlug: z.string(),
}).strict()
export const discussionResponseSchema = z.object({ discussion: discussionSchema }).strict()
export const discussionDeleteResponseSchema = z.object({ deleted: z.boolean() }).strict()
export const discussionReportResponseSchema = z.object({
  report: z.object({
    id: z.string(),
    discussionId: z.string(),
    reason: z.string(),
    status: z.string(),
  }).strict(),
}).strict()

// --- Discussion moderation ---------------------------------------------------

export const moderationReportSchema = z.object({
  id: z.string(),
  discussionId: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  reason: z.string(),
  details: z.string(),
  status: z.enum(['open', 'resolved', 'dismissed']),
  discussionStatus: discussionStatusSchema,
  discussionBody: z.string(),
  reporter: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
  resolvedBy: nullableString,
  resolvedAt: z.string().datetime({ offset: true }).nullable().optional(),
  resolutionNote: nullableString,
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict()
export const moderationReportListResponseSchema = z.object({
  items: z.array(moderationReportSchema),
}).strict()
export const moderationActionResponseSchema = z.object({
  discussion: z.object({ id: z.string(), status: discussionStatusSchema }).strict(),
}).strict()
export const reportTransitionResponseSchema = z.object({
  report: z.object({
    id: z.string(),
    discussionId: z.string(),
    status: z.string(),
    resolvedBy: z.string(),
  }).strict(),
}).strict()

// --- Knowledge graph -------------------------------------------------------

export const relationTypeSchema = z.enum(['related', 'prerequisite', 'builds_on', 'extends', 'contradicts'])
export const relationStatusSchema = z.enum(['proposed', 'accepted', 'rejected'])
export const articleRelationSchema = z.object({
  id: z.string(),
  sourceArticleId: z.string(),
  targetArticleId: z.string(),
  sourceSlug: z.string(),
  targetSlug: z.string(),
  relationType: relationTypeSchema,
  status: relationStatusSchema,
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  decidedAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict()
export const articleRelationsResponseSchema = z.object({ items: z.array(articleRelationSchema) }).strict()
export const relationResponseSchema = z.object({ relation: articleRelationSchema }).strict()
export const knowledgeGraphEntityNodeSchema = z.object({
  id: z.string(),
  kind: z.literal('entity'),
  type: z.enum(['concept', 'person', 'organization', 'event']),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
}).strict()
export const knowledgeGraphEntityEdgeSchema = z.object({
  id: z.string(),
  kind: z.string().optional(),
  relationType: z.string(),
  status: z.string().optional(),
  source: z.string(),
  target: z.string(),
}).strict()
export const knowledgeGraphEntityLinkSchema = z.object({
  articleSlug: z.string(),
  title: z.string().optional(),
  entity: z.string(),
  role: z.string().optional(),
}).strict()
export const knowledgeGraphSchema = z.object({
  center: z.object({
    id: z.string(), slug: z.string(), title: z.string(),
    topicName: z.string().nullable().optional(), topicSlug: z.string().nullable().optional(),
  }).strict().nullable(),
  nodes: z.array(z.object({
    id: z.string(), slug: z.string(), title: z.string(),
    topicName: z.string().nullable().optional(), topicSlug: z.string().nullable().optional(),
  }).strict()),
  edges: z.array(z.object({
    id: z.string(),
    source: z.string(),
    target: z.string(),
    sourceSlug: z.string(),
    targetSlug: z.string(),
    relationType: relationTypeSchema,
  }).strict()),
  entities: z.object({
    nodes: z.array(knowledgeGraphEntityNodeSchema),
    edges: z.array(knowledgeGraphEntityEdgeSchema),
    links: z.array(knowledgeGraphEntityLinkSchema),
  }).strict().optional(),
}).strict()

export const articleWriteInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(320),
  topic: z.string().trim().min(1),
  tags: z.array(z.string().trim().min(1).max(80)).max(30),
  content: z.string().trim().min(1),
  references: z.array(referenceValue),
}).strict()
export const preparePublicationRequestSchema = z.object({
  kind: z.enum(['article-create', 'article-revision', 'article-fork']),
  walletAddress: z.string().trim().min(3).max(160),
  articleSlug: z.string().optional(),
  sourceSlug: z.string().optional(),
  sourceRevisionId: z.string().optional(),
  article: articleWriteInputSchema,
  revisionSummary: z.string().max(500).optional(),
  idempotencyKey: z.string().min(8).max(160),
}).strict().superRefine((value, context) => {
  if (value.kind === 'article-revision' && !value.articleSlug) context.addIssue({ code: 'custom', path: ['articleSlug'], message: 'Required for article revisions.' })
  if (value.kind === 'article-revision' && !value.revisionSummary) context.addIssue({ code: 'custom', path: ['revisionSummary'], message: 'Required for article revisions.' })
  if (value.kind === 'article-create' && value.articleSlug) context.addIssue({ code: 'custom', path: ['articleSlug'], message: 'Not allowed for article creation.' })
  if (value.kind === 'article-fork' && !value.sourceSlug) context.addIssue({ code: 'custom', path: ['sourceSlug'], message: 'Required for article forks.' })
  if (value.kind !== 'article-fork' && (value.sourceSlug || value.sourceRevisionId)) context.addIssue({ code: 'custom', path: ['sourceSlug'], message: 'Only allowed for article forks.' })
})
export const preparedPublicationSchema = z.object({
  publicationId: z.string(),
  status: z.literal('awaiting-wallet'),
  contentHash: z.string(),
  expectedWalletAddress: z.string().min(1),
  transaction: z.object({
    chainId: z.string().min(1),
    rpcUrl: httpUrl,
    realmPath: z.string().min(1),
    functionName: z.enum(['PublishArticle', 'PublishReviewedRevision', 'ForkArticle']),
    args: z.array(z.string()),
    memo: z.string(),
  }).strict(),
  expiresAt: z.string().datetime({ offset: true }),
}).strict()
export const submitPublicationRequestSchema = z.object({ transactionHash: z.string().min(1), chainId: z.string().min(1) }).strict()
export const publicationStatusSchema = z.enum(['awaiting-wallet', 'submitted', 'indexing', 'confirmed', 'failed', 'expired'])
export const publicationStatusResponseSchema = z.object({
  publicationId: z.string(),
  status: publicationStatusSchema,
  contentHash: z.string(),
  transactionHash: nullableString,
  articleSlug: nullableString,
  revisionId: nullableString,
  verificationStatus: verificationStatusSchema.nullable().optional(),
  explorerUrl: allowedTransactionUrl.nullable().optional(),
  failureCode: nullableString,
  failureMessage: nullableString,
  updatedAt: z.string().datetime({ offset: true }),
}).strict()

// --- Edit proposals ---------------------------------------------------------

export const proposalStatusSchema = z.enum(['open', 'approved', 'rejected', 'merged', 'withdrawn', 'stale'])
export const proposalReviewSchema = z.object({
  id: z.string(),
  proposalId: z.string(),
  verdict: reviewVerdictSchema,
  body: z.string(),
  accuracyOk: z.boolean().nullable(),
  sourcesOk: z.boolean().nullable(),
  qualityOk: z.boolean().nullable(),
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }).nullable().optional(),
  reviewer: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
}).strict()
export const editProposalSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  baseRevisionId: z.string(),
  baseRevisionNumber: z.number().int().positive().nullable().optional(),
  baseContentHash: nullableString,
  proposerId: z.string(),
  proposer: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
  origin: z.enum(['human', 'ai']),
  sourceArticleId: nullableString,
  sourceRevisionId: nullableString,
  title: z.string(),
  summary: z.string(),
  topic: z.string(),
  tags: z.array(z.string()),
  content: z.string(),
  referenceUrls: z.array(z.string()),
  rationale: z.string(),
  contentHash: z.string(),
  status: proposalStatusSchema,
  reviewHash: nullableString,
  mergedRevisionId: nullableString,
  mergedAt: z.string().datetime({ offset: true }).nullable().optional(),
  stale: z.boolean().optional(),
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }).nullable().optional(),
  reviews: z.array(proposalReviewSchema),
}).strict()
export const proposalSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  open: z.number().int().nonnegative(),
  approved: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
  merged: z.number().int().nonnegative(),
  withdrawn: z.number().int().nonnegative(),
  stale: z.number().int().nonnegative(),
}).strict()
export const articleProposalsResponseSchema = z.object({
  articleSlug: z.string(),
  currentRevisionId: nullableString,
  items: z.array(editProposalSchema),
  summary: proposalSummarySchema,
}).strict()
export const proposalListResponseSchema = z.object({ items: z.array(editProposalSchema) }).strict()
export const proposalResponseSchema = z.object({ proposal: editProposalSchema }).strict()

// --- Collaborative workspaces ----------------------------------------------

export const collaborationRoleSchema = z.enum(['owner', 'editor'])
export const collaborationMemberStatusSchema = z.enum(['invited', 'accepted', 'removed'])
export const collaborationStatusSchema = z.enum(['active', 'submitted', 'closed'])
export const contributorRefSchema = z.object({ username: z.string(), name: z.string(), address: z.string().nullable().optional() }).strict().nullable()
export const collaborationMemberSchema = z.object({
  contributorId: z.string(),
  contributor: contributorRefSchema,
  role: collaborationRoleSchema,
  status: collaborationMemberStatusSchema,
  joinedAt: nullableString,
  createdAt: nullableString,
}).strict()
export const collaborationWorkspaceSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  baseRevisionId: z.string(),
  baseRevisionNumber: z.number().int().positive().nullable(),
  ownerId: z.string(),
  owner: contributorRefSchema,
  title: z.string(),
  summary: z.string(),
  topic: z.string(),
  tags: z.array(z.string()),
  content: z.string(),
  referenceUrls: z.array(z.string()),
  version: z.number().int().positive(),
  status: collaborationStatusSchema,
  proposalId: nullableString,
  members: z.array(collaborationMemberSchema),
  createdAt: nullableString,
  updatedAt: nullableString,
}).strict()
export const collaborationWorkspaceResponseSchema = z.object({ workspace: collaborationWorkspaceSchema }).strict()
export const collaborationListResponseSchema = z.object({ items: z.array(collaborationWorkspaceSchema) }).strict()
export const collaborationMemberResponseSchema = z.object({ member: collaborationMemberSchema }).strict()
export const collaborationSnapshotSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  version: z.number().int().positive(),
  editorId: nullableString,
  editor: contributorRefSchema,
  title: nullableString,
  summary: nullableString,
  topic: nullableString,
  tags: z.array(z.string()),
  content: nullableString,
  referenceUrls: z.array(z.string()),
  createdAt: nullableString,
}).strict()
export const collaborationSnapshotsResponseSchema = z.object({ items: z.array(collaborationSnapshotSchema) }).strict()
export const collaborationCompareResponseSchema = z.object({
  before: collaborationSnapshotSchema,
  after: collaborationSnapshotSchema,
}).strict()
export const collaborationSubmitResponseSchema = z.object({
  workspace: collaborationWorkspaceSchema,
  proposal: editProposalSchema,
}).strict()

// --- Disputes and retractions ----------------------------------------------

export const disputeStatusSchema = z.enum(['open', 'accepted', 'rejected', 'withdrawn'])
export const claimDisputeSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  revisionId: z.string(),
  revisionNumber: z.number().int().positive().nullable().optional(),
  reporterId: z.string(),
  reporter: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
  claimText: z.string(),
  reason: z.string(),
  evidenceUrls: z.array(z.string()),
  status: disputeStatusSchema,
  resolutionNote: nullableString,
  resolvedBy: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
  resolvedAt: z.string().datetime({ offset: true }).nullable().optional(),
  correctionProposalId: nullableString,
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict()
export const articleRetractionSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  revisionId: nullableString,
  revisionNumber: z.number().int().positive().nullable().optional(),
  retractedById: z.string(),
  retractedBy: z.object({ username: z.string(), name: z.string() }).strict().nullable(),
  reason: z.string(),
  active: z.boolean(),
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  withdrawnAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict()
export const articleDisputesResponseSchema = z.object({
  articleSlug: z.string(),
  disputes: z.array(claimDisputeSchema),
  retractions: z.array(articleRetractionSchema),
}).strict()
export const disputeListResponseSchema = z.object({ items: z.array(claimDisputeSchema) }).strict()
export const disputeResponseSchema = z.object({ dispute: claimDisputeSchema }).strict()
export const retractionResponseSchema = z.object({ retraction: articleRetractionSchema }).strict()

// --- Subject communities -----------------------------------------------------

export const communityRefSchema = z.object({ username: z.string(), name: z.string() }).strict()
export const communitySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  topic: z.object({ name: z.string(), slug: nullableString }).strict().nullable(),
  createdBy: communityRefSchema.nullable(),
  createdById: nullableString,
  memberCount: z.number().int().nonnegative(),
  articleCount: z.number().int().nonnegative(),
  viewerRole: z.enum(['creator', 'steward', 'member']).nullable().optional(),
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict()
export const communityPageSchema = z.object({ items: z.array(communitySchema), ...pageFields }).strict()
export const communityMemberSchema = z.object({
  contributorId: z.string(),
  role: z.enum(['member', 'steward']),
  joinedAt: z.string().datetime({ offset: true }).nullable().optional(),
  contributor: communityRefSchema.nullable(),
  ownerAddress: nullableString,
}).strict()
export const communityMembersResponseSchema = z.object({ items: z.array(communityMemberSchema) }).strict()
export const communityCuratedArticleSchema = z.object({
  articleId: z.string(),
  articleSlug: z.string(),
  title: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  addedBy: communityRefSchema.nullable(),
  addedAt: z.string().datetime({ offset: true }).nullable().optional(),
  review: z.object({
    status: z.enum(['none', 'requested', 'reviewed']),
    flaggedAt: z.string().datetime({ offset: true }).nullable().optional(),
    flaggedById: nullableString,
    reviewedAt: z.string().datetime({ offset: true }).nullable().optional(),
    reviewedById: nullableString,
    note: nullableString,
  }).strict(),
}).strict()
export const communityArticlesResponseSchema = z.object({
  items: z.array(communityCuratedArticleSchema),
  ...pageFields,
}).strict()
export const communityDetailResponseSchema = z.object({
  community: communitySchema,
  stewards: z.array(communityMemberSchema),
  featuredArticles: z.array(communityCuratedArticleSchema),
}).strict()
export const communityResponseSchema = z.object({ community: communitySchema }).strict()
export const communityJoinResponseSchema = z.object({
  communityId: z.string(),
  role: z.string(),
  joined: z.boolean().optional(),
}).strict()
export const communityItemResponseSchema = z.object({ item: communityCuratedArticleSchema, added: z.boolean().optional() }).strict()
export const communityGenericResponseSchema = z.object({
  communityId: z.string().optional(),
  articleId: z.string().optional(),
  contributorId: z.string().optional(),
  member: communityMemberSchema.optional(),
  item: communityCuratedArticleSchema.optional(),
  removed: z.boolean().optional(),
  left: z.boolean().optional(),
}).strict()

// --- Learning paths ---------------------------------------------------------

export const learningPathItemSchema = z.object({
  position: z.number().int().positive(),
  articleId: z.string(),
  articleSlug: z.string(),
  title: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  note: z.string(),
}).strict()
export const learningPathProgressSchema = z.object({
  completed: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  items: z.array(z.object({ articleId: z.string(), completed: z.boolean() }).strict()),
}).strict()
export const learningPathSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  author: communityRefSchema.nullable(),
  authorId: nullableString,
  status: z.enum(['draft', 'published', 'archived']),
  publishedAt: z.string().datetime({ offset: true }).nullable().optional(),
  itemCount: z.number().int().nonnegative().optional(),
  items: z.array(learningPathItemSchema).optional(),
  progress: learningPathProgressSchema.nullable().optional(),
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict()
export const learningPathPageSchema = z.object({ items: z.array(learningPathSchema), ...pageFields }).strict()
export const learningPathResponseSchema = z.object({ path: learningPathSchema, added: z.boolean().optional() }).strict()

// --- Editorial governance ---------------------------------------------------

export const governanceTallySchema = z.object({
  for: z.number().int().nonnegative(),
  against: z.number().int().nonnegative(),
  abstain: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  quorumMet: z.boolean(),
  decided: z.number().int().nonnegative(),
  threshold: z.number(),
}).strict()
export const governanceProposalSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  category: z.enum(['policy', 'editorial-rule', 'other']),
  author: communityRefSchema.nullable(),
  status: z.enum(['open', 'passed', 'failed', 'withdrawn']),
  persistedStatus: z.enum(['open', 'passed', 'failed', 'withdrawn']).optional(),
  opensAt: z.string().datetime({ offset: true }).nullable().optional(),
  closesAt: z.string().datetime({ offset: true }).nullable().optional(),
  quorum: z.number().int().positive(),
  passThreshold: z.number(),
  tally: governanceTallySchema.nullable().optional(),
  closedAt: z.string().datetime({ offset: true }).nullable().optional(),
  viewerVote: z.enum(['for', 'against', 'abstain']).nullable().optional(),
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  updatedAt: z.string().datetime({ offset: true }).nullable().optional(),
}).strict()
export const governanceProposalPageSchema = z.object({ items: z.array(governanceProposalSchema), ...pageFields }).strict()
export const governanceProposalResponseSchema = z.object({ proposal: governanceProposalSchema }).strict()
export const governanceCloseResponseSchema = z.object({
  proposal: governanceProposalSchema,
  closed: z.boolean(),
}).strict()

export type PreparedPublication = z.infer<typeof preparedPublicationSchema>
export type PublicationStatusResponse = z.infer<typeof publicationStatusResponseSchema>
export type ApiArticle = z.infer<typeof articleSchema>
export type ApiArticleSummary = z.infer<typeof articleSummarySchema>
export type ApiTopic = z.infer<typeof topicSchema>
export type ApiContributor = z.infer<typeof contributorSchema>
export type ApiRevision = z.infer<typeof revisionSchema>
export type ApiRevisionDetail = z.infer<typeof revisionDetailSchema>
export type ApiActivityEvent = z.infer<typeof activityEventSchema>
export type ApiSearchHit = z.infer<typeof searchHitSchema>
export type ApiNotification = z.infer<typeof notificationSchema>
export type ApiReviewRequest = z.infer<typeof reviewRequestSchema>
export type ApiReview = z.infer<typeof reviewSchema>
export type ApiArticleReviews = z.infer<typeof articleReviewsResponseSchema>
export type ApiSourceCheck = z.infer<typeof sourceCheckSchema>
export type ApiArticleSources = z.infer<typeof articleSourcesResponseSchema>
export type ApiSourceHistoryResponse = z.infer<typeof articleSourceHistoryResponseSchema>
export type ApiDiscussion = z.infer<typeof discussionSchema>
export type ApiModerationReport = z.infer<typeof moderationReportSchema>
export type ApiArticleRelation = z.infer<typeof articleRelationSchema>
export type ApiEditProposal = z.infer<typeof editProposalSchema>
export type ApiCollaborationWorkspace = z.infer<typeof collaborationWorkspaceSchema>
export type ApiCollaborationMember = z.infer<typeof collaborationMemberSchema>
export type ApiCollaborationSnapshot = z.infer<typeof collaborationSnapshotSchema>
export type ApiProposalReview = z.infer<typeof proposalReviewSchema>
export type ApiArticleProposals = z.infer<typeof articleProposalsResponseSchema>
export type ApiClaimDispute = z.infer<typeof claimDisputeSchema>
export type ApiArticleRetraction = z.infer<typeof articleRetractionSchema>
export type ApiArticleDisputes = z.infer<typeof articleDisputesResponseSchema>
export type ApiKnowledgeGraph = z.infer<typeof knowledgeGraphSchema>
export type ApiForkOrigin = z.infer<typeof forkOriginSchema>
export type ApiArticleForks = z.infer<typeof articleForksResponseSchema>
export type ApiArticleForkSource = z.infer<typeof articleForkSourceResponseSchema>
export type ApiAttributionCertificate = z.infer<typeof attributionCertificateSchema>
export type ApiCertificateVerifyResult = z.infer<typeof certificateVerifyResponseSchema>
export type ApiKey = z.infer<typeof apiKeySchema>
export type ApiKeyCreateResponse = z.infer<typeof apiKeyCreateResponseSchema>
export type ApiCommunity = z.infer<typeof communitySchema>
export type ApiCommunityMember = z.infer<typeof communityMemberSchema>
export type ApiCommunityArticle = z.infer<typeof communityCuratedArticleSchema>
export type ApiLearningPath = z.infer<typeof learningPathSchema>
export type ApiLearningPathItem = z.infer<typeof learningPathItemSchema>
export type ApiGovernanceProposal = z.infer<typeof governanceProposalSchema>
export type ApiPage<T> = { items: T[]; nextCursor?: string | null; total?: number | null }

// --- Product expansion phase -------------------------------------------------

export const articleClaimSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  revisionId: z.string(),
  revisionNumber: z.number().int().nullable().optional(),
  claimText: z.string(),
  referenceIndex: z.number().int().nullable().optional(),
  referenceUrl: z.string().nullable().optional(),
  evidenceUrls: z.array(z.string()),
  status: z.string(),
  createdBy: contributorRefSchema.optional(),
  createdAt: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
}).strict()

export const articleClaimsResponseSchema = z.object({
  articleSlug: z.string(),
  currentRevisionId: z.string().nullable().optional(),
  items: z.array(articleClaimSchema),
  counts: z.object({
    total: z.number().int(), active: z.number().int(), verified: z.number().int(),
    disputed: z.number().int(), sourced: z.number().int(),
  }).strict(),
}).strict()
export type ApiArticleClaim = z.infer<typeof articleClaimSchema>
export type ApiArticleClaims = z.infer<typeof articleClaimsResponseSchema>

export const claimSourceAssessmentSchema = z.object({
  id: z.string(),
  claimSourceId: z.string(),
  claimId: z.string(),
  verdict: z.string(),
  rationale: z.string().nullable().optional(),
  assessor: contributorRefSchema.optional(),
  createdAt: z.string().nullable().optional(),
  supersededAt: z.string().nullable().optional(),
}).strict()
export type ApiClaimSourceAssessment = z.infer<typeof claimSourceAssessmentSchema>

export const claimSourceQualityAssessmentSchema = z.object({
  id: z.string(),
  claimSourceId: z.string(),
  claimId: z.string(),
  authority: z.string().optional(),
  sourceKind: z.string().optional(),
  peerReviewed: z.string().optional(),
  methodology: z.string().optional(),
  rationale: z.string().nullable().optional(),
  assessor: contributorRefSchema.optional(),
  createdAt: z.string().nullable().optional(),
  supersededAt: z.string().nullable().optional(),
}).strict()
export type ApiClaimSourceQualityAssessment = z.infer<typeof claimSourceQualityAssessmentSchema>

export const claimSourceSchema = z.object({
  id: z.string(),
  claimId: z.string(),
  revisionId: z.string(),
  referenceUrl: z.string(),
  sourceType: z.string(),
  availability: z.object({
    status: z.string(),
    httpStatus: z.number().int().nullable().optional(),
    checkedAt: z.string().nullable().optional(),
  }).strict().nullable().optional(),
  createdBy: contributorRefSchema.optional(),
  createdAt: z.string().nullable().optional(),
  assessments: z.array(claimSourceAssessmentSchema),
  qualityAssessments: z.array(claimSourceQualityAssessmentSchema).optional(),
}).strict()
export type ApiClaimSource = z.infer<typeof claimSourceSchema>

export const claimSourcesResponseSchema = z.object({
  claim: articleClaimSchema,
  sources: z.array(claimSourceSchema),
}).strict()
export type ApiClaimSources = z.infer<typeof claimSourcesResponseSchema>

export const claimAssessmentHistoryResponseSchema = z.object({
  claimId: z.string(),
  items: z.array(claimSourceAssessmentSchema),
}).strict()
export type ApiClaimAssessmentHistory = z.infer<typeof claimAssessmentHistoryResponseSchema>

export const claimAssessmentResponseSchema = z.object({
  assessment: claimSourceAssessmentSchema,
}).strict()
export type ApiClaimAssessment = z.infer<typeof claimAssessmentResponseSchema>

export const claimQualityAssessmentResponseSchema = z.object({
  assessment: claimSourceQualityAssessmentSchema,
}).strict()
export type ApiClaimQualityAssessment = z.infer<typeof claimQualityAssessmentResponseSchema>

export const transparencyDimensionSchema = z.object({
  key: z.string(), label: z.string(), score: z.number().nullable(),
  weight: z.number().optional(),
  explanation: z.string(), pending: z.boolean().optional(),
  sampleSize: z.number().int().optional(),
  estimated: z.boolean().optional(),
}).strict()

export const articleTransparencySchema = z.object({
  articleSlug: z.string(),
  score: z.number().int(),
  grade: z.string(),
  scoreVersion: z.number().int().optional(),
  confidenceLevel: z.string().optional(),
  sampleSize: z.number().int().optional(),
  pendingDimensions: z.array(z.string()).optional(),
  insufficientEvidence: z.boolean().optional(),
  calculatedAt: z.string().optional(),
  scoreBreakdown: z.array(transparencyDimensionSchema).optional(),
  generatedAt: z.string(),
  dimensions: z.array(transparencyDimensionSchema),
  signals: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
}).strict()
export type ApiArticleTransparency = z.infer<typeof articleTransparencySchema>

export const platformTransparencySchema = z.object({
  generatedAt: z.string(),
  articlesAssessed: z.number().int(),
  averageScore: z.number().nullable(),
  gradeDistribution: z.record(z.string(), z.number().int()),
  items: z.array(z.object({ slug: z.string(), title: z.string(), score: z.number().int(), grade: z.string() }).strict()),
}).strict()
export type ApiPlatformTransparency = z.infer<typeof platformTransparencySchema>

export const archiveReplicaSchema = z.object({
  name: z.string().nullable().optional(),
  uri: z.string().nullable().optional(),
  kind: z.string().nullable().optional(),
  provider: z.string().nullable().optional(),
  failureDomain: z.string().nullable().optional(),
  authenticated: z.boolean().nullable().optional(),
  independent: z.boolean().nullable().optional(),
  ok: z.boolean().nullable().optional(),
  verified: z.boolean().nullable().optional(),
  status: z.number().int().nullable().optional(),
  error: z.string().nullable().optional(),
}).strict()

export const archiveRecordSchema = z.object({
  id: z.string(),
  revisionId: z.string(),
  revisionNumber: z.number().int().nullable().optional(),
  articleSlug: z.string().nullable().optional(),
  contentHash: z.string(),
  bytes: z.number().int().nullable().optional(),
  status: z.string(),
  replicas: z.array(archiveReplicaSchema),
  downloadUrl: z.string().nullable().optional(),
  archivedAt: z.string().nullable().optional(),
  lastVerifiedAt: z.string().nullable().optional(),
}).strict()

export const articleArchiveResponseSchema = z.object({
  articleSlug: z.string(),
  currentRevisionArchived: z.boolean(),
  items: z.array(archiveRecordSchema),
}).strict()
export type ApiArchiveRecord = z.infer<typeof archiveRecordSchema>
export type ApiArticleArchive = z.infer<typeof articleArchiveResponseSchema>

const archiveStoreConfigSchema = z.object({
  name: z.string(),
  kind: z.string(),
  provider: z.string().nullable(),
  providerDeclared: z.boolean().nullable().optional(),
  failureDomain: z.string().nullable(),
  failureDomainDeclared: z.boolean().nullable().optional(),
  authenticated: z.boolean().nullable(),
  independent: z.boolean(),
}).strict()

export const archiveStatusSchema = z.object({
  total: z.number().int(), archived: z.number().int(), failed: z.number().int(),
  bytes: z.number(), lastArchivedAt: z.string().nullable(),
  storage: z.string(),
  durable: z.boolean().optional(),
  problems: z.array(z.string()).optional(),
  storageConfig: z.object({
    production: z.boolean(),
    durable: z.boolean(),
    problems: z.array(z.string()),
    strictReplicaPolicy: z.boolean(),
    primary: archiveStoreConfigSchema,
    localBaseline: archiveStoreConfigSchema.nullable(),
    replicas: z.array(archiveStoreConfigSchema),
  }).strict().optional(),
  replicas: z.number().int().optional(),
  localBaseline: z.boolean().optional(),
  replicaPolicy: z.string().optional(),
  policy: z.object({ retention: z.string(), granularity: z.string(), integrity: z.string() }).strict(),
}).strict()
export type ApiArchiveStatus = z.infer<typeof archiveStatusSchema>

export const articleAnalyticsSchema = z.object({
  articleSlug: z.string(),
  days: z.number().int(),
  totalViews: z.number().int(),
  recentViews: z.number().int(),
  lastViewDay: z.string().nullable(),
  series: z.array(z.object({ day: z.string(), views: z.number().int() }).strict()),
  engagement: z.object({
    totals: z.object({
      saves: z.number().int(), completions: z.number().int(), follows: z.number().int(),
      discussions: z.number().int(), proposals: z.number().int(),
      acceptedCorrections: z.number().int(), revisionEvents: z.number().int(),
    }).strict(),
    series: z.array(z.object({
      day: z.string(), saves: z.number().int(), completions: z.number().int(),
      follows: z.number().int(), discussions: z.number().int(), proposals: z.number().int(),
      acceptedCorrections: z.number().int(), revisionEvents: z.number().int(),
    }).strict()),
  }).strict().optional(),
  revisionCount: z.number().int().nullable(),
}).strict()
export type ApiArticleAnalytics = z.infer<typeof articleAnalyticsSchema>

export const platformAnalyticsSchema = z.object({
  days: z.number().int(),
  items: z.array(z.object({ articleSlug: z.string(), title: z.string(), views: z.number().int() }).strict()),
}).strict()
export type ApiPlatformAnalytics = z.infer<typeof platformAnalyticsSchema>

const translationLinkSchema = z.object({
  direction: z.string(),
  articleId: z.string(),
  articleSlug: z.string(),
  title: z.string(),
  summary: z.string(),
  language: z.string(),
  basedOnRevisionId: z.string().nullable().optional(),
  outdated: z.boolean().optional(),
  sourceCurrentRevisionId: z.string().nullable().optional(),
  createdBy: contributorRefSchema.optional(),
  createdAt: z.string().nullable().optional(),
}).strict()

export const articleTranslationsResponseSchema = z.object({
  articleSlug: z.string(),
  language: z.string(),
  currentRevisionId: z.string().nullable().optional(),
  translations: z.array(translationLinkSchema),
  translatedBy: z.array(translationLinkSchema),
}).strict()
export type ApiArticleTranslations = z.infer<typeof articleTranslationsResponseSchema>

export const translationProposalEventSchema = z.object({
  id: z.string(),
  proposalId: z.string(),
  fromStatus: z.string().nullable().optional(),
  toStatus: z.string(),
  action: z.string(),
  actor: contributorRefSchema.optional(),
  reason: z.string().nullable().optional(),
  sourceRevisionId: z.string().nullable().optional(),
  targetArticleId: z.string().nullable().optional(),
  translatedContentHash: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
}).strict()
export type ApiTranslationProposalEvent = z.infer<typeof translationProposalEventSchema>

export const translationProposalSchema = z.object({
  id: z.string(),
  sourceArticleId: z.string(),
  sourceSlug: z.string(),
  sourceTitle: z.string(),
  sourceRevisionId: z.string().nullable().optional(),
  sourceRevisionNumber: z.number().int().nullable().optional(),
  targetArticleId: z.string().nullable().optional(),
  targetSlug: z.string().nullable().optional(),
  targetTitle: z.string().nullable().optional(),
  targetLanguage: z.string(),
  translatedContentHash: z.string().nullable().optional(),
  proposedBy: contributorRefSchema.optional(),
  status: z.string(),
  reviewedBy: contributorRefSchema.optional(),
  decisionReason: z.string().nullable().optional(),
  outdated: z.boolean().optional(),
  createdAt: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
  reviewedAt: z.string().nullable().optional(),
  events: z.array(translationProposalEventSchema).optional(),
}).strict()
export type ApiTranslationProposal = z.infer<typeof translationProposalSchema>

export const translationProposalHistoryResponseSchema = z.object({
  articleSlug: z.string(),
  items: z.array(translationProposalSchema),
}).strict()
export type ApiTranslationProposalHistory = z.infer<typeof translationProposalHistoryResponseSchema>

export const translationProposalListResponseSchema = z.object({
  items: z.array(translationProposalSchema),
}).strict()
export const translationProposalResponseSchema = z.object({
  proposal: translationProposalSchema,
}).strict()

export const entitySchema = z.object({
  id: z.string(), type: z.string(), slug: z.string(), name: z.string(), description: z.string(),
  articleCount: z.number().int(), relationCount: z.number().int(),
  createdBy: contributorRefSchema.optional(),
  createdAt: z.string().nullable().optional(), updatedAt: z.string().nullable().optional(),
}).strict()
export type ApiEntity = z.infer<typeof entitySchema>

export const entityPageSchema = z.object({ items: z.array(entitySchema), ...pageFields }).strict()
export type ApiEntityPage = ApiPage<ApiEntity>

export const entityRelationSchema = z.object({
  id: z.string(),
  source: z.object({ id: z.string(), slug: z.string(), name: z.string(), type: z.string() }).strict(),
  target: z.object({ id: z.string(), slug: z.string(), name: z.string(), type: z.string() }).strict(),
  relationType: z.string(), status: z.string(),
  createdBy: contributorRefSchema.optional(),
  createdAt: z.string().nullable().optional(), decidedAt: z.string().nullable().optional(),
}).strict()
export type ApiEntityRelation = z.infer<typeof entityRelationSchema>

export const entityLinkSchema = z.object({
  articleId: z.string(), articleSlug: z.string(), title: z.string(),
  entity: z.object({ id: z.string(), slug: z.string(), name: z.string(), type: z.string() }).strict(),
  role: z.string(), createdAt: z.string().nullable().optional(),
}).strict()
export type ApiEntityLink = z.infer<typeof entityLinkSchema>

export const entityDetailSchema = z.object({
  entity: entitySchema,
  relations: z.array(entityRelationSchema),
  articles: z.array(entityLinkSchema),
}).strict()
export type ApiEntityDetail = z.infer<typeof entityDetailSchema>

export const entityArticlesResponseSchema = z.object({ items: z.array(entityLinkSchema) }).strict()
export const entityRelationsResponseSchema = z.object({ items: z.array(entityRelationSchema) }).strict()

export const knowledgeGapsResponseSchema = z.object({
  mode: z.string(),
  assessed: z.number().int(),
  items: z.array(z.object({
    articleSlug: z.string(), title: z.string(), summary: z.string(),
    words: z.number().int(), references: z.number().int(), claims: z.number().int(), reviews: z.number().int(),
    missing: z.array(z.string()), score: z.number().int(),
    updatedAt: z.string().nullable().optional(),
  }).strict()),
}).strict()
export type ApiKnowledgeGaps = z.infer<typeof knowledgeGapsResponseSchema>

export const aiSummarySchema = z.object({
  articleSlug: z.string(), mode: z.string(), summary: z.string(), lead: z.string().nullable(),
  readingTime: z.number().int(), disclaimer: z.string(),
}).strict()
export type ApiAiSummary = z.infer<typeof aiSummarySchema>

export const aiQualitySchema = z.object({
  articleSlug: z.string(), mode: z.string(), score: z.number().int(), grade: z.string(),
  stats: z.object({ words: z.number().int(), sections: z.number().int(), references: z.number().int(), claims: z.number().int() }).strict(),
  issues: z.array(z.object({ code: z.string(), severity: z.string(), message: z.string() }).strict()),
  suggestions: z.array(z.object({ code: z.string(), message: z.string() }).strict()),
  disclaimer: z.string(),
}).strict()
export type ApiAiQuality = z.infer<typeof aiQualitySchema>

export const aiDuplicatesSchema = z.object({
  articleSlug: z.string(), mode: z.string(), available: z.boolean(),
  model: z.string().optional(), threshold: z.number().optional(),
  message: z.string().optional(), disclaimer: z.string().optional(),
  items: z.array(z.object({
    articleSlug: z.string(), title: z.string(), summary: z.string(),
    similarity: z.number(), updatedAt: z.string().nullable().optional(),
  }).strict()),
}).strict()
export type ApiAiDuplicates = z.infer<typeof aiDuplicatesSchema>

export const aiClaimsDetectSchema = z.object({
  articleSlug: z.string(), mode: z.string(), referenceCount: z.number().int(), recordedClaims: z.number().int(),
  items: z.array(z.object({ text: z.string(), sentenceIndex: z.number().int(), needsSource: z.boolean() }).strict()),
  disclaimer: z.string(),
}).strict()
export type ApiAiClaimsDetect = z.infer<typeof aiClaimsDetectSchema>

export const aiAssistantSchema = z.object({
  articleSlug: z.string(), mode: z.string(), question: z.string(), answer: z.string(),
  passages: z.array(z.object({ heading: z.string().nullable(), text: z.string(), relevance: z.number() }).strict()),
  disclaimer: z.string(),
}).strict()
export type ApiAiAssistant = z.infer<typeof aiAssistantSchema>

export const aiCitationsSchema = z.object({
  articleSlug: z.string().nullable(), mode: z.string(),
  existingReferences: z.array(z.object({ index: z.number().int(), url: z.string() }).strict()),
  uncitedSentences: z.array(z.object({ text: z.string(), sentenceIndex: z.number().int() }).strict()),
  knownSources: z.array(z.object({ url: z.string(), title: z.string().nullable(), publisher: z.string().nullable() }).strict()),
  suggestedSources: z.array(z.object({
    url: z.string(), title: z.string().nullable(), publisher: z.string().nullable(),
    suggestedFor: z.string().optional(), articleSlug: z.string().optional(),
  }).strict()),
  disclaimer: z.string(),
}).strict()
export type ApiAiCitations = z.infer<typeof aiCitationsSchema>

export const aiProposalSchema = z.object({
  id: z.string(),
  proposalType: z.string(),
  ownerAddress: z.string(),
  draftId: z.string().nullable().optional(),
  articleId: z.string().nullable().optional(),
  articleSlug: z.string().nullable().optional(),
  articleTitle: z.string().nullable().optional(),
  revisionId: z.string().nullable().optional(),
  requestedById: z.string().nullable().optional(),
  requestedByUsername: z.string().nullable().optional(),
  requestedByName: z.string().nullable().optional(),
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  inputHash: z.string().nullable().optional(),
  output: z.record(z.string(), z.unknown()),
  suggestedSources: z.array(z.unknown()),
  status: z.string(),
  reviewedById: z.string().nullable().optional(),
  reviewedByUsername: z.string().nullable().optional(),
  reviewedByName: z.string().nullable().optional(),
  decisionReason: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
  reviewedAt: z.string().nullable().optional(),
}).strict()
export type ApiAiProposal = z.infer<typeof aiProposalSchema>

export const aiProposalListResponseSchema = z.object({
  items: z.array(aiProposalSchema),
}).strict()
export const aiProposalResponseSchema = z.object({
  proposal: aiProposalSchema,
  provider: z.object({
    enabled: z.boolean(), provider: z.string().nullable(), model: z.string().nullable(),
    baseUrl: z.string().optional(),
  }).strict().optional(),
  // Present when a draft proposal was explicitly applied to its draft.
  applied: z.boolean().optional(),
  draftId: z.string().nullable().optional(),
  content: z.string().optional(),
  draft: z.unknown().optional(),
}).strict()

export const followedArticleSchema = z.object({
  articleId: z.string(), articleSlug: z.string(), title: z.string(), summary: z.string(),
  tags: z.array(z.string()), followedAt: z.string().nullable().optional(),
}).strict()
export const followedContributorSchema = z.object({
  contributorId: z.string(), username: z.string(), name: z.string(), bio: z.string().nullable(),
  followedAt: z.string().nullable().optional(),
}).strict()
export const followsResponseSchema = z.object({
  articles: z.array(followedArticleSchema), contributors: z.array(followedContributorSchema),
}).strict()
export type ApiFollows = z.infer<typeof followsResponseSchema>

export const digestResponseSchema = z.object({
  week: z.string(), since: z.string(), itemCount: z.number().int(),
  items: z.array(z.object({
    articleSlug: z.string(), title: z.string(), revisionNumber: z.number().int(),
    revisionSummary: z.string(), createdAt: z.string().nullable(),
    author: contributorRefSchema.optional(), via: z.string(), topicName: z.string().nullable(),
  }).strict()),
  sent: z.boolean(), alreadySentThisWeek: z.boolean(), notificationsEnabled: z.boolean(),
}).strict()
export type ApiDigest = z.infer<typeof digestResponseSchema>

export const qualificationSchema = z.object({
  contributorId: z.string(), topicId: z.string(),
  topic: z.object({ name: z.string(), slug: z.string() }).strict().nullable().optional(),
  status: z.string(), note: z.string().nullable().optional(),
  decidedBy: contributorRefSchema.optional(),
  createdAt: z.string().nullable().optional(), decidedAt: z.string().nullable().optional(),
  contributor: z.object({ username: z.string(), name: z.string() }).strict().optional(),
}).strict()
export const qualificationsResponseSchema = z.object({ items: z.array(qualificationSchema) }).strict()
export type ApiQualification = z.infer<typeof qualificationSchema>
export type ApiQualifications = z.infer<typeof qualificationsResponseSchema>

export const claimStatusEventSchema = z.object({
  id: z.string(),
  fromStatus: z.string().nullable().optional(),
  toStatus: z.string(),
  reason: z.string().nullable().optional(),
  evidenceUrls: z.array(z.string()),
  source: z.string(),
  actor: contributorRefSchema.nullable().optional(),
  createdAt: z.string().nullable().optional(),
}).strict()
export type ApiClaimStatusEvent = z.infer<typeof claimStatusEventSchema>

export const claimDetailResponseSchema = z.object({
  claim: articleClaimSchema,
  events: z.array(claimStatusEventSchema),
}).strict()
export type ApiClaimDetail = z.infer<typeof claimDetailResponseSchema>

export const claimDecisionResponseSchema = z.object({
  claim: articleClaimSchema,
  event: claimStatusEventSchema,
  disputeId: z.string().nullable().optional(),
}).strict()
export type ApiClaimDecision = z.infer<typeof claimDecisionResponseSchema>

export const archiveSnapshotResponseSchema = z.object({
  articleSlug: z.string().nullable().optional(),
  revisionRef: z.string().nullable().optional(),
  contentHash: z.string(),
  revisionNumber: z.number().int().nullable().optional(),
  archivedAt: z.string().nullable().optional(),
  snapshot: z.looseObject({}),
}).strict()
export type ApiArchiveSnapshot = z.infer<typeof archiveSnapshotResponseSchema>

export const topicQualificationsResponseSchema = z.object({
  topic: z.object({ name: z.string(), slug: z.string() }).strict(),
  items: z.array(z.object({
    contributorId: z.string(),
    username: z.string(),
    name: z.string(),
    reputationScore: z.number(),
    approvedAt: z.string().nullable().optional(),
  }).strict()),
}).strict()
export type ApiTopicQualifications = z.infer<typeof topicQualificationsResponseSchema>

export const revokeAllQualificationsResponseSchema = z.object({
  revoked: z.number().int(),
  qualifications: z.array(z.looseObject({})),
}).strict()
export type ApiRevokeAllQualifications = z.infer<typeof revokeAllQualificationsResponseSchema>

export const claimListResponseSchema = z.object({ items: z.array(articleClaimSchema) }).strict()
export const entityListResponseSchema = z.object({ items: z.array(entitySchema) }).strict()
export const entityRelationResponseSchema = z.object({ relation: entityRelationSchema }).strict()
export const articleEntitiesResponseSchema = z.object({ items: z.array(entityLinkSchema) }).strict()
export const translationLinkResponseSchema = z.object({
  articleSlug: z.string(), translationSlug: z.string(), language: z.string(), linked: z.boolean(),
}).strict()
export const articleLanguageResponseSchema = z.object({ articleSlug: z.string(), language: z.string() }).strict()
export const archiveActionResponseSchema = z.object({
  articleSlug: z.string(),
  record: archiveRecordSchema.optional(),
  archived: z.number().int().optional(),
  items: z.array(archiveRecordSchema).optional(),
}).passthrough()
export const viewResponseSchema = z.object({ articleSlug: z.string(), counted: z.boolean() }).strict()

export const followToggleResponseSchema = z.looseObject({ following: z.boolean() })
export const claimResponseSchema = z.object({ claim: articleClaimSchema }).strict()
export const claimDeleteResponseSchema = z.object({ id: z.string(), removed: z.boolean() }).strict()
export const entityResponseSchema = z.object({ entity: entitySchema }).strict()
export const entityLinkResponseSchema = z.looseObject({
  articleSlug: z.string(), entitySlug: z.string(), linked: z.boolean(), role: z.string().optional(),
})
export const qualificationActionResponseSchema = z.object({ qualification: z.looseObject({}) }).strict()

export const qualificationEventSchema = z.object({
  id: z.string(),
  contributorId: z.string(),
  topic: z.object({ name: z.string(), slug: z.string() }).strict().nullable().optional(),
  fromStatus: z.string().nullable().optional(),
  toStatus: z.string(),
  actor: contributorRefSchema.nullable().optional(),
  reason: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
}).strict()
export const qualificationHistoryResponseSchema = z.object({ items: z.array(qualificationEventSchema) }).strict()
export type ApiQualificationEvent = z.infer<typeof qualificationEventSchema>
