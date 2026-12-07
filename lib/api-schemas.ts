import { z } from 'zod'
import { appConfig } from '@/lib/app-config'

function parseUrl(value: string) {
  try { return new URL(value) } catch { return null }
}

const httpUrl = z.url({ protocol: /^https?$/, error: 'URL must be a valid HTTP or HTTPS URL.' })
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
  references: z.array(httpUrl),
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

export const contributorSchema = z.object({
  username: z.string(),
  name: z.string(),
  bio: nullableString,
  articles: z.number().int().nonnegative(),
  revisions: z.number().int().nonnegative(),
  avatarUrl: nullableUrl,
  walletAddress: nullableString,
  joinedAt: z.string().datetime({ offset: true }).nullable().optional(),
  websiteUrl: nullableUrl,
}).strict()
export const contributorPageSchema = z.object({ items: z.array(contributorSchema), ...pageFields }).strict()
export const contributorDetailSchema = z.object({ contributor: contributorSchema, recentArticles: z.array(articleSummarySchema).optional() }).strict()
export const contributorLinkResponseSchema = z.object({ contributor: contributorSchema }).strict()

export const searchHitSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('article'), article: articleSummarySchema }).strict(),
  z.object({ type: z.literal('topic'), topic: topicSchema }).strict(),
  z.object({ type: z.literal('contributor'), contributor: contributorSchema }).strict(),
])
export const searchResponseSchema = z.object({ query: z.string(), items: z.array(searchHitSchema), ...pageFields }).strict()

export const revisionSchema = z.object({
  id: z.string(),
  articleId: z.string(),
  articleSlug: z.string().optional(),
  number: z.number().int().positive(),
  author: z.string(),
  authorUsername: nullableString,
  createdAt: z.string().datetime({ offset: true }),
  summary: z.string(),
  contentHash: z.string(),
  previousContentHash: nullableString,
  transactionHash: nullableString,
  verificationStatus: verificationStatusSchema,
})
export const revisionDetailSchema = revisionSchema.extend({
  content: z.string(),
  snapshot: z.object({ title: z.string(), summary: z.string(), topic: z.string(), tags: z.array(z.string()), content: z.string(), references: z.array(httpUrl) }).strict(),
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
export const bookmarkListSchema = z.object({ items: z.array(z.string()) }).strict()
export const bookmarkResponseSchema = z.object({ articleSlug: z.string(), saved: z.boolean() }).strict()
export const preferencesSchema = z.object({ theme: z.enum(['light', 'dark', 'system']) }).strict()
export const profileResponseSchema = z.object({ contributor: contributorSchema.nullable() }).strict()
export const profileUpdateResponseSchema = z.object({ contributor: contributorSchema }).strict()

export const articleWriteInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(320),
  topic: z.string().trim().min(1),
  tags: z.array(z.string().trim().min(1).max(80)).max(30),
  content: z.string().trim().min(1),
  references: z.array(httpUrl),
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
    functionName: z.literal('PublishArticle'),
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
export type ApiPage<T> = { items: T[]; nextCursor?: string | null; total?: number | null }
