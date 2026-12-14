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
  updatedAt: z.string().datetime({ offset: true }),
  readingTime: z.number().int().positive(),
  revisions: z.number().int().positive(),
  verificationStatus: verificationStatusSchema,
  contentHash: nullableString,
}).strict()

export const articleSchema = z.object({
  ...articleSummarySchema.shape,
  createdAt: z.string().datetime({ offset: true }).nullable().optional(),
  content: z.string(),
  references: z.array(referenceValue),
  transactionHash: nullableString,
}).strict()

export const articlePageSchema = z.object({ items: z.array(articleSummarySchema), ...pageFields }).strict()
export const articleDetailSchema = z.object({ article: articleSchema }).strict()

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
  z.object({ type: z.literal('article'), article: articleSummarySchema, similarity: z.number().min(0).max(1).optional() }).strict(),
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
export const preferencesSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  notifyArticleUpdates: z.boolean().optional(),
  notifyReviewActivity: z.boolean().optional(),
  notifyDiscussionReplies: z.boolean().optional(),
  notifyFollowedTopics: z.boolean().optional(),
  notifySourceHealth: z.boolean().optional(),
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
export const knowledgeGraphSchema = z.object({
  center: z.object({ id: z.string(), slug: z.string(), title: z.string() }).strict().nullable(),
  nodes: z.array(z.object({ id: z.string(), slug: z.string(), title: z.string() }).strict()),
  edges: z.array(z.object({
    id: z.string(),
    source: z.string(),
    target: z.string(),
    sourceSlug: z.string(),
    targetSlug: z.string(),
    relationType: relationTypeSchema,
  }).strict()),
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
  kind: z.enum(['article-create', 'article-revision']),
  walletAddress: z.string().trim().min(3).max(160),
  articleSlug: z.string().optional(),
  article: articleWriteInputSchema,
  revisionSummary: z.string().max(500).optional(),
  idempotencyKey: z.string().min(8).max(160),
}).strict().superRefine((value, context) => {
  if (value.kind === 'article-revision' && !value.articleSlug) context.addIssue({ code: 'custom', path: ['articleSlug'], message: 'Required for article revisions.' })
  if (value.kind === 'article-revision' && !value.revisionSummary) context.addIssue({ code: 'custom', path: ['revisionSummary'], message: 'Required for article revisions.' })
  if (value.kind === 'article-create' && value.articleSlug) context.addIssue({ code: 'custom', path: ['articleSlug'], message: 'Not allowed for article creation.' })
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
    functionName: z.enum(['PublishArticle', 'PublishReviewedRevision']),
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
export type ApiProposalReview = z.infer<typeof proposalReviewSchema>
export type ApiArticleProposals = z.infer<typeof articleProposalsResponseSchema>
export type ApiClaimDispute = z.infer<typeof claimDisputeSchema>
export type ApiArticleRetraction = z.infer<typeof articleRetractionSchema>
export type ApiArticleDisputes = z.infer<typeof articleDisputesResponseSchema>
export type ApiKnowledgeGraph = z.infer<typeof knowledgeGraphSchema>
export type ApiPage<T> = { items: T[]; nextCursor?: string | null; total?: number | null }
