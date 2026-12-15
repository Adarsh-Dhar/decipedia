import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { ApiClientError } from '@/lib/api-client'
import { assertSameOriginMutation } from '@/lib/auth/request-security'
import { walletApiAuth } from '@/lib/api-auth'
import { createApiRepositories } from '@/lib/api-repositories'
import { preparePublicationRequestSchema, submitPublicationRequestSchema } from '@/lib/api-schemas'

const listQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  topic: z.string().trim().max(120).optional(),
  tag: z.string().trim().max(80).optional(),
  author: z.string().trim().max(80).optional(),
  language: z.string().trim().max(12).optional(),
  type: z.enum(['all', 'articles', 'topics', 'contributors', 'article-created', 'article-updated', 'revision-published', 'concept', 'person', 'organization', 'event']).optional(),
  sort: z.enum(['updated', 'reading', 'revisions', 'articles', 'contributions', 'recent', 'verified', 'reputation', 'discussion', 'approvalsGiven', 'reviewsReceived', 'reviewsGiven']).optional(),
  cursor: z.string().max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  unreadOnly: z.enum(['true', 'false']).optional(),
  status: z.string().trim().max(20).optional(),
  actor: z.string().max(80).optional(),
  articleSlug: z.string().max(160).optional(),
  fromRevisionId: z.string().max(160).optional(),
  toRevisionId: z.string().max(160).optional(),
  revision: z.string().max(160).optional(),
  mode: z.enum(['lexical', 'semantic']).optional(),
  article: z.string().max(160).optional(),
  depth: z.coerce.number().int().min(1).max(3).optional(),
  from: z.coerce.number().int().positive().optional(),
  to: z.coerce.number().int().positive().optional(),
  days: z.coerce.number().int().min(1).max(365).optional(),
  entities: z.enum(['true', '1', 'false', '0']).optional(),
})

function queryParams(request: NextRequest) {
  const parsed = listQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
  if (!parsed.success) throw new ApiClientError('Invalid API query parameters.', 400)
  return parsed.data
}

async function requestJson(request: NextRequest): Promise<unknown> {
  try { return await request.json() }
  catch { throw new ApiClientError('The request body must contain valid JSON.', 400) }
}

function apiError(error: unknown) {
  const status = error instanceof ApiClientError ? error.status : 500
  const requestId = error instanceof ApiClientError ? error.requestId : undefined
  const message = error instanceof ApiClientError ? error.message : 'The content service could not complete this request.'
  const code = status === 404 ? 'NOT_FOUND' : status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : status === 429 ? 'RATE_LIMITED' : status >= 500 ? 'UPSTREAM_ERROR' : 'INVALID_REQUEST'
  return NextResponse.json({ error: { code, message, requestId: requestId ?? null } }, { status: status >= 400 && status <= 599 ? status : 500 })
}

const publicApi = createApiRepositories()

function authenticatedApi(request: NextRequest) {
  return createApiRepositories(walletApiAuth(request))
}

export async function GET(request: NextRequest, context: { params: Promise<{ segments: string[] }> }) {
  try {
    const { segments } = await context.params
    const query = queryParams(request)
    const signal = request.signal
    const auth = authenticatedApi(request)
    let result: unknown

    if (segments[0] === 'status' && segments.length === 1) {
      if (!process.env.BACKEND_API_URL) {
        result = { configured: false, reachable: false, healthy: false, status: 'unconfigured' }
      } else {
        try {
          const health = await publicApi.health(signal)
          result = { configured: true, reachable: true, healthy: health.status === 'ok', version: health.version, status: health.status }
        } catch (error) {
          const failure = error instanceof ApiClientError ? error : new ApiClientError('The backend health check failed.', 503)
          return NextResponse.json({ configured: true, reachable: false, healthy: false, status: 'unreachable', error: { message: failure.message } }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
        }
      }
    } else if (segments[0] === 'articles' && segments.length === 1) {
      result = await publicApi.articles.list({ query: query.q, topic: query.topic, tag: query.tag, author: query.author, language: query.language, sort: query.sort as 'updated' | 'reading' | 'revisions' | undefined, cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'articles' && segments.length === 2) {
      const article = await publicApi.articles.get(segments[1], signal)
      result = article ? { article } : undefined
    } else if (segments[0] === 'articles' && segments[2] === 'revisions' && segments.length === 3) {
      result = await publicApi.revisions.list(segments[1], { cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'articles' && segments[2] === 'revisions' && segments[3] === 'compare' && segments.length === 4) {
      if (!query.fromRevisionId || !query.toRevisionId) throw new ApiClientError('Both revision IDs are required.', 400)
      result = await publicApi.revisions.compare(segments[1], query.fromRevisionId, query.toRevisionId, signal)
    } else if (segments[0] === 'articles' && segments[2] === 'revisions' && segments[4] === 'certificate' && segments.length === 5) {
      result = await publicApi.certificates.forRevision(segments[1], segments[3], signal)
    } else if (segments[0] === 'certificates' && segments.length === 2) {
      result = await publicApi.certificates.get(segments[1], signal)
    } else if (segments[0] === 'articles' && segments[2] === 'revisions' && segments.length === 4) {
      result = await publicApi.revisions.get(segments[1], segments[3], signal)
    } else if (segments[0] === 'articles' && segments[2] === 'sources' && segments[3] === 'history' && segments.length === 4) {
      result = await publicApi.articles.sourcesHistory(segments[1], signal)
    } else if (segments[0] === 'articles' && segments[2] === 'sources' && segments.length === 3) {
      result = await publicApi.articles.sources(segments[1], { revision: query.revision, signal })
    } else if (segments[0] === 'articles' && segments[2] === 'provenance' && segments.length === 3) {
      result = await publicApi.articles.provenance(segments[1], signal)
    } else if (segments[0] === 'shared' && segments[1] === 'bookmark-collections' && segments.length === 3) {
      result = await publicApi.shared.bookmarkCollection(segments[2], signal)
    } else if (segments[0] === 'articles' && segments[2] === 'export' && segments.length === 3) {
      const format = request.nextUrl.searchParams.get('format') || 'json'
      if (!['json', 'md', 'html', 'pdf'].includes(format)) throw new ApiClientError('format must be one of: json, md, html, pdf.', 400)
      const baseUrl = process.env.BACKEND_API_URL
      if (!baseUrl) throw new ApiClientError('API mode requires BACKEND_API_URL.', 503)
      const upstreamUrl = new URL(`v1/articles/${encodeURIComponent(segments[1])}/export`, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
      upstreamUrl.searchParams.set('format', format)
      const upstream = await fetch(upstreamUrl, { cache: 'no-store' })
      if (!upstream.ok) {
        const payload = await upstream.json().catch(() => null) as { error?: { message?: string } } | null
        throw new ApiClientError(payload?.error?.message || `The export failed (${upstream.status}).`, upstream.status)
      }
      return new NextResponse(upstream.body, {
        status: 200,
        headers: {
          'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
          'Content-Disposition': upstream.headers.get('content-disposition') || `attachment; filename="article-${segments[1]}.${format}"`,
          'Cache-Control': 'private, no-store',
        },
      })
    } else if (segments[0] === 'articles' && segments[2] === 'fork-source' && segments.length === 3) {
      result = await publicApi.articles.forkSource(segments[1], signal)
    } else if (segments[0] === 'articles' && segments[2] === 'forks' && segments.length === 3) {
      result = await publicApi.articles.forks(segments[1], signal)
    } else if (segments[0] === 'articles' && segments[2] === 'claims' && segments.length === 4) {
      result = await publicApi.articles.claim(segments[1], segments[3], signal)
    } else if (segments[0] === 'articles' && segments[2] === 'archive' && segments.length === 4) {
      result = await publicApi.articles.archiveSnapshot(segments[1], segments[3], signal)
    } else if (segments[0] === 'articles' && ['reviews', 'discussions', 'relations', 'proposals', 'disputes', 'claims', 'transparency', 'archive', 'analytics', 'translations'].includes(segments[2]) && segments.length === 3) {
      const slug = segments[1]
      if (segments[2] === 'reviews') result = await publicApi.articles.reviews(slug, signal)
      else if (segments[2] === 'discussions') result = await publicApi.articles.discussions(slug, signal)
      else if (segments[2] === 'proposals') result = await publicApi.articles.proposals(slug, signal)
      else if (segments[2] === 'disputes') result = await publicApi.articles.disputes(slug, signal)
      else if (segments[2] === 'claims') result = await publicApi.articles.claims(slug, { revision: query.revision, status: query.status, signal })
      else if (segments[2] === 'transparency') result = await publicApi.articles.transparency(slug, signal)
      else if (segments[2] === 'archive') result = await publicApi.articles.archive(slug, signal)
      else if (segments[2] === 'analytics') result = await publicApi.articles.analytics(slug, { days: query.days, signal })
      else if (segments[2] === 'translations') result = await publicApi.articles.translations(slug, signal)
      else result = await publicApi.articles.relations(slug, signal)
    } else if (segments[0] === 'articles' && segments[2] === 'ai' && segments.length === 4) {
      const slug = segments[1]
      const action = segments[3]
      if (action === 'summary') result = await publicApi.ai.summary(slug, signal)
      else if (action === 'quality') result = await publicApi.ai.quality(slug, signal)
      else if (action === 'duplicates') result = await publicApi.ai.duplicates(slug, { limit: query.limit, signal })
      else if (action === 'claims-detect') result = await publicApi.ai.detectClaims(slug, signal)
      else if (action === 'assistant') {
        const question = request.nextUrl.searchParams.get('q') || ''
        if (question.length < 3) throw new ApiClientError('The assistant requires a question of at least 3 characters.', 400)
        result = await publicApi.ai.assistant(slug, question, signal)
      } else if (action === 'citation-suggestions') result = await publicApi.ai.citationSuggestions(slug, { text: request.nextUrl.searchParams.get('text') || undefined, limit: query.limit, signal })
      else return apiError(new ApiClientError('The requested content resource does not exist.', 404))
    } else if (segments[0] === 'knowledge-graph' && segments.length === 1) {
      result = await publicApi.knowledgeGraph.get({ article: query.article, depth: query.depth, limit: query.limit, entities: query.entities === 'true' || query.entities === '1' }, signal)
    } else if (segments[0] === 'entities' && segments.length === 1) {
      result = await publicApi.entities.list({ type: query.type as 'concept' | 'person' | 'organization' | 'event' | undefined, q: query.q, cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'entities' && segments[2] === 'articles' && segments.length === 3) {
      result = await publicApi.entities.articles(segments[1], signal)
    } else if (segments[0] === 'entities' && segments[2] === 'relations' && segments.length === 3) {
      result = await publicApi.entities.relations(segments[1], signal)
    } else if (segments[0] === 'entities' && segments.length === 2) {
      result = await publicApi.entities.get(segments[1], signal)
    } else if (segments[0] === 'transparency' && segments.length === 1) {
      result = await publicApi.trust.platformTransparency({ limit: query.limit, signal })
    } else if (segments[0] === 'archive' && segments.length === 1) {
      result = await publicApi.trust.archiveStatus(signal)
    } else if (segments[0] === 'archive' && segments[1] === 'snapshots' && segments.length === 3) {
      result = await publicApi.trust.archiveSnapshotByHash(segments[2], signal)
    } else if (segments[0] === 'analytics' && segments.length === 1) {
      result = await publicApi.trust.platformAnalytics({ days: query.days, limit: query.limit, signal })
    } else if (segments[0] === 'knowledge-gaps' && segments.length === 1) {
      result = await publicApi.ai.knowledgeGaps({ limit: query.limit, signal })
    } else if (segments[0] === 'search' && segments.length === 1) {
      if (!query.q || query.q.length < 2) throw new ApiClientError('Search requires at least two characters.', 400)
      result = await publicApi.search.query(query.q, { type: query.type as 'all' | 'articles' | 'topics' | 'contributors' | undefined, mode: query.mode, cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'topics' && segments.length === 1) {
      result = await publicApi.topics.list({ query: query.q, cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'topics' && segments.length === 2) {
      result = await publicApi.topics.get(segments[1], signal)
    } else if (segments[0] === 'topics' && segments[2] === 'articles' && segments.length === 3) {
      result = await publicApi.topics.articles(segments[1], { sort: query.sort as 'updated' | 'reading' | 'revisions' | undefined, cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'contributors' && segments.length === 1) {
      result = await publicApi.contributors.list({ query: query.q, sort: query.sort as 'articles' | 'revisions' | 'contributions' | 'recent' | 'verified' | 'reputation' | 'discussion' | 'approvalsGiven' | 'reviewsReceived' | 'reviewsGiven' | undefined, cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'contributors' && segments[1] === 'by-wallet' && segments.length === 3) {
      result = await publicApi.contributors.byWallet(segments[2], signal)
    } else if (segments[0] === 'contributors' && segments[2] === 'articles' && segments.length === 3) {
      result = await publicApi.contributors.articles(segments[1], { cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'contributors' && segments[2] === 'activity' && segments.length === 3) {
      result = await publicApi.contributors.activity(segments[1], { cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'contributors' && segments[2] === 'expertise' && segments.length === 3) {
      result = await publicApi.contributors.expertise(segments[1], signal)
    } else if (segments[0] === 'contributors' && segments.length === 2) {
      result = await publicApi.contributors.get(segments[1], signal)
    } else if (segments[0] === 'activity' && segments.length === 1) {
      result = await publicApi.activity.list({ type: query.type as 'article-created' | 'article-updated' | 'revision-published' | undefined, actor: query.actor, articleSlug: query.articleSlug, cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'me' && segments[1] === 'contributions' && segments.length === 2) {
      result = await auth.me.contributions({ cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'me' && segments[1] === 'notifications' && segments.length === 2) {
      result = await auth.me.notifications({ unreadOnly: query.unreadOnly === 'true', cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'me' && segments[1] === 'profile' && segments.length === 2) {
      result = { contributor: await auth.me.profile(signal) }
    } else if (segments[0] === 'me' && segments[1] === 'drafts' && segments.length === 2) {
      result = await auth.me.drafts(signal)
    } else if (segments[0] === 'me' && segments[1] === 'ai-proposals' && segments.length === 2) {
      result = await auth.me.myAiProposals({ articleSlug: query.article, limit: query.limit, signal })
    } else if (segments[0] === 'me' && segments[1] === 'bookmarks' && segments.length === 2) {
      result = await auth.me.bookmarks(signal)
    } else if (segments[0] === 'me' && segments[1] === 'bookmarks' && segments[2] === 'export' && segments.length === 3) {
      const format = request.nextUrl.searchParams.get('format') || 'json'
      const collectionId = request.nextUrl.searchParams.get('collectionId') || ''
      if (!['json', 'md', 'html', 'pdf'].includes(format)) throw new ApiClientError('format must be one of: json, md, html, pdf.', 400)
      if (format !== 'json') {
        // Raw export passthrough: stream the backend's file response.
        const baseUrl = process.env.BACKEND_API_URL
        if (!baseUrl) throw new ApiClientError('API mode requires BACKEND_API_URL.', 503)
        const token = await walletApiAuth(request).getAccessToken()
        const upstreamUrl = new URL('v1/me/bookmarks/export', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
        upstreamUrl.searchParams.set('format', format)
        if (collectionId) upstreamUrl.searchParams.set('collectionId', collectionId)
        const upstream = await fetch(upstreamUrl, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
        if (!upstream.ok) {
          const payload = await upstream.json().catch(() => null) as { error?: { message?: string } } | null
          throw new ApiClientError(payload?.error?.message || `The export failed (${upstream.status}).`, upstream.status)
        }
        const extension = { md: 'md', html: 'html', pdf: 'pdf' }[format] || 'json'
        return new NextResponse(upstream.body, {
          status: 200,
          headers: {
            'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
            'Content-Disposition': `attachment; filename="decipedia-saved-articles.${extension}"`,
            'Cache-Control': 'private, no-store',
          },
        })
      }
      result = await auth.me.exportBookmarks({ collectionId: collectionId || undefined, signal })
    } else if (segments[0] === 'me' && segments[1] === 'api-keys' && segments.length === 2) {
      result = await auth.me.apiKeys(signal)
    } else if (segments[0] === 'me' && segments[1] === 'bookmark-collections' && segments.length === 2) {
      result = await auth.me.bookmarkCollections(signal)
    } else if (segments[0] === 'me' && segments[1] === 'followed-topics' && segments.length === 2) {
      result = await auth.me.topicFollows(signal)
    } else if (segments[0] === 'me' && segments[1] === 'preferences' && segments.length === 2) {
      result = await auth.me.preferences(signal)
    } else if (segments[0] === 'me' && segments[1] === 'review-requests' && segments.length === 2) {
      result = await auth.me.reviewRequests(signal)
    } else if (segments[0] === 'me' && segments[1] === 'proposals' && segments.length === 2) {
      result = await auth.me.proposals(signal)
    } else if (segments[0] === 'me' && segments[1] === 'proposal-reviews' && segments.length === 2) {
      result = await auth.me.proposalReviews(signal)
    } else if (segments[0] === 'me' && segments[1] === 'disputes' && segments.length === 2) {
      result = await auth.me.disputes(signal)
    } else if (segments[0] === 'me' && segments[1] === 'collaborations' && segments.length === 2) {
      result = await auth.me.collaborations(signal)
    } else if (segments[0] === 'me' && segments[1] === 'collaborations' && segments.length === 3) {
      result = await auth.me.collaboration(segments[2], signal)
    } else if (segments[0] === 'me' && segments[1] === 'collaborations' && segments[3] === 'snapshots' && segments.length === 4) {
      result = query.from !== undefined && query.to !== undefined
        ? await auth.me.compareCollaborationSnapshots(segments[2], query.from, query.to, signal)
        : await auth.me.collaborationSnapshots(segments[2], signal)
    } else if (segments[0] === 'communities' && segments.length === 1) {
      result = await publicApi.communities.list({ cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'communities' && segments.length === 2) {
      result = await publicApi.communities.get(segments[1], signal)
    } else if (segments[0] === 'communities' && segments[2] === 'articles' && segments.length === 3) {
      result = await publicApi.communities.articles(segments[1], { cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'communities' && segments[2] === 'members' && segments.length === 3) {
      result = await publicApi.communities.members(segments[1], signal)
    } else if (segments[0] === 'learning-paths' && segments.length === 1) {
      result = await publicApi.learningPaths.list({ cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'learning-paths' && segments.length === 2) {
      result = await publicApi.learningPaths.get(segments[1], signal)
    } else if (segments[0] === 'governance' && segments[1] === 'proposals' && segments.length === 2) {
      result = await publicApi.governance.proposals({ status: query.status, cursor: query.cursor, limit: query.limit }, signal)
    } else if (segments[0] === 'governance' && segments[1] === 'proposals' && segments.length === 3) {
      result = await publicApi.governance.proposal(segments[2], signal)
    } else if (segments[0] === 'me' && segments[1] === 'communities' && segments.length === 2) {
      result = await auth.me.communities(signal)
    } else if (segments[0] === 'me' && segments[1] === 'communities' && segments.length === 3) {
      result = await auth.me.getCommunity(segments[2], signal)
    } else if (segments[0] === 'me' && segments[1] === 'communities' && segments[3] === 'review-queue' && segments.length === 4) {
      result = await auth.me.communityReviewQueue(segments[2], signal)
    } else if (segments[0] === 'me' && segments[1] === 'communities' && segments[3] === 'members' && segments.length === 4) {
      result = await auth.me.communityMembers(segments[2], signal)
    } else if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments.length === 2) {
      result = await auth.me.learningPaths(signal)
    } else if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments.length === 3) {
      result = await auth.me.getLearningPath(segments[2], signal)
    } else if (segments[0] === 'me' && segments[1] === 'governance' && segments[2] === 'proposals' && segments.length === 3) {
      result = await auth.me.governanceProposals(signal)
    } else if (segments[0] === 'me' && segments[1] === 'governance' && segments[2] === 'proposals' && segments.length === 4) {
      result = await auth.me.governanceProposal(segments[3], signal)
    } else if (segments[0] === 'me' && segments[1] === 'moderation' && segments[2] === 'reports' && segments.length === 3) {
      result = await auth.me.moderationReports({ status: query.status, limit: query.limit }, signal)
    } else if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'relations' && segments.length === 4) {
      result = await auth.me.articleRelations(segments[2], signal)
    } else if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'entities' && segments.length === 4) {
      result = await auth.me.articleEntities(segments[2], signal)
    } else if (segments[0] === 'me' && segments[1] === 'follows' && segments.length === 2) {
      result = await auth.me.follows(signal)
    } else if (segments[0] === 'me' && segments[1] === 'digest' && segments.length === 2) {
      result = await auth.me.digest({ signal })
    } else if (segments[0] === 'me' && segments[1] === 'reviewer-qualifications' && segments.length === 2) {
      result = await auth.me.qualifications(signal)
    } else if (segments[0] === 'me' && segments[1] === 'reviewer-qualifications' && segments[2] === 'pending' && segments.length === 3) {
      result = await auth.me.pendingQualifications(signal)
    } else if (segments[0] === 'me' && segments[1] === 'reviewer-qualifications' && segments[2] === 'topics' && segments.length === 4) {
      result = await auth.me.topicQualifications(segments[3], signal)
    } else if (segments[0] === 'me' && segments[1] === 'claims' && segments.length === 2) {
      result = await auth.me.claims(signal)
    } else if (segments[0] === 'me' && segments[1] === 'entities' && segments.length === 2) {
      result = await auth.me.myEntities(signal)
    } else if (segments[0] === 'me' && segments.length === 1) {
      result = await auth.me.current(signal)
    } else if (segments[0] === 'publications' && segments.length === 2) {
      result = await auth.publications.status(segments[1], signal)
    } else {
      return apiError(new ApiClientError('The requested content resource does not exist.', 404))
    }

    if (result === undefined) return apiError(new ApiClientError('The requested content resource does not exist.', 404))
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return apiError(error)
  }
}

const markReadSchema = z.object({ read: z.boolean() }).strict()
const contributorLinkSchema = z.object({
  username: z.string().trim().min(1).max(80),
  claimToken: z.string().min(16).max(256),
}).strict()
const contributorCreateSchema = z.object({
  username: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(80),
  bio: z.string().trim().max(500).optional(),
}).strict()
const profileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  bio: z.string().trim().max(500),
}).strict()
const draftWriteSchema = z.object({
  title: z.string().max(160),
  summary: z.string().max(320),
  topic: z.string().max(120),
  tags: z.array(z.string().max(80)).max(30),
  references: z.array(z.string().max(500)).max(30),
  content: z.string().max(200_000),
  articleSlug: z.string().max(160).nullable().optional(),
}).passthrough()
const bookmarkWriteSchema = z.object({
  articleSlug: z.string().trim().min(1).max(160),
  collectionId: z.string().uuid().optional(),
}).strict()
const bookmarkUpdateSchema = z.object({
  collectionId: z.string().uuid().nullable().optional(),
  read: z.boolean().optional(),
  progress: z.number().int().min(0).max(100).optional(),
}).strict()
const bookmarkCollectionCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  shared: z.boolean().optional(),
}).strict()
const bookmarkCollectionUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(500).optional(),
  shared: z.boolean().optional(),
}).strict()
const topicFollowSchema = z.object({ following: z.boolean() }).strict()
const preferencesWriteSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  notifyArticleUpdates: z.boolean().optional(),
  notifyReviewActivity: z.boolean().optional(),
  notifyDiscussionReplies: z.boolean().optional(),
  notifyFollowedTopics: z.boolean().optional(),
  notifySourceHealth: z.boolean().optional(),
  notifyDigest: z.boolean().optional(),
}).strict()
const reviewSubmitSchema = z.object({
  verdict: z.enum(['approved', 'changes_requested', 'rejected']),
  summary: z.string().trim().min(1).max(2000),
}).strict()
const discussionCreateSchema = z.object({
  body: z.string().trim().min(1).max(5000),
  parentId: z.string().max(64).optional(),
  revisionId: z.string().max(64).optional(),
}).strict()
const discussionReportSchema = z.object({
  reason: z.enum(['spam', 'harassment', 'misinformation', 'off_topic', 'other']),
  details: z.string().max(1000).optional(),
}).strict()
const relationProposeSchema = z.object({
  targetSlug: z.string().trim().min(1).max(160),
  relationType: z.enum(['related', 'prerequisite', 'builds_on', 'extends', 'contradicts']),
}).strict()
const relationDecideSchema = z.object({ status: z.enum(['accepted', 'rejected']) }).strict()
const moderationActionSchema = z.object({
  action: z.enum(['hide', 'restore']),
  reportId: z.string().max(64).optional(),
}).strict()
const urlValue = z.string().trim().url().max(2000)
const reportNoteSchema = z.object({ note: z.string().max(1000).optional() }).strict()
const proposalCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(320),
  topic: z.string().trim().min(1).max(120),
  tags: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  content: z.string().trim().min(1).max(200_000),
  referenceUrls: z.array(urlValue).max(30).optional(),
  rationale: z.string().trim().max(2000).optional(),
  baseRevisionId: z.string().max(64).optional(),
}).strict()
const proposalReviewSubmitSchema = z.object({
  verdict: z.enum(['approved', 'changes_requested', 'rejected']),
  body: z.string().trim().max(4000).optional(),
  accuracyOk: z.boolean().optional(),
  sourcesOk: z.boolean().optional(),
  qualityOk: z.boolean().optional(),
}).strict()
const proposalMergeSchema = z.object({
  idempotencyKey: z.string().min(8).max(160),
  walletAddress: z.string().trim().min(3).max(160).optional(),
  revisionSummary: z.string().trim().max(500).optional(),
}).strict()
const disputeReportSchema = z.object({
  claimText: z.string().trim().min(1).max(1000),
  reason: z.string().trim().min(1).max(2000),
  evidenceUrls: z.array(urlValue).max(10).optional(),
  revisionId: z.string().max(64).optional(),
}).strict()
const disputeResolveSchema = z.object({
  status: z.enum(['accepted', 'rejected']),
  resolutionNote: z.string().trim().max(2000).optional(),
  correctionProposalId: z.string().max(64).optional(),
}).strict()
const retractionCreateSchema = z.object({
  reason: z.string().trim().min(1).max(2000),
  revisionId: z.string().max(64).optional(),
}).strict()
const collaborationSaveSchema = z.object({
  version: z.number().int().positive(),
  title: z.string().trim().min(1).max(160),
  summary: z.string().max(320).optional(),
  topic: z.string().trim().min(1).max(120),
  tags: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  content: z.string().min(1).max(200_000),
  referenceUrls: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
}).strict()
const collaborationInviteSchema = z.object({
  username: z.string().trim().min(1).max(80).optional(),
  contributorId: z.string().uuid().optional(),
}).strict().refine((value) => value.username || value.contributorId, { message: 'username or contributorId is required.' })
const collaborationSubmitSchema = z.object({
  rationale: z.string().trim().max(2000).optional(),
}).strict()
const communityCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().max(80).optional(),
  description: z.string().trim().max(1000).optional(),
  topic: z.string().trim().max(120).optional(),
}).strict()
const communityArticleAddSchema = z.object({
  articleSlug: z.string().trim().min(1).max(160),
}).strict()
const communityReviewSchema = z.object({
  note: z.string().trim().max(1000).optional(),
}).strict()
const communityMemberRoleSchema = z.object({
  role: z.enum(['member', 'steward']),
}).strict()
const learningPathCreateSchema = z.object({
  title: z.string().trim().min(1).max(160),
  slug: z.string().trim().max(120).optional(),
  description: z.string().trim().max(1000).optional(),
}).strict()
const learningPathUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
}).strict()
const learningPathItemSchema = z.object({
  articleSlug: z.string().trim().min(1).max(160),
  note: z.string().trim().max(500).optional(),
  position: z.number().int().min(1).optional(),
}).strict()
const learningPathReorderSchema = z.object({
  articleSlugs: z.array(z.string().trim().min(1).max(160)).min(1).max(200),
}).strict()
const progressSchema = z.object({
  completed: z.boolean().optional(),
}).strict()
const governanceCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(10_000),
  category: z.enum(['policy', 'editorial-rule', 'other']).optional(),
  closesAt: z.string().trim().min(1).max(64),
  quorum: z.number().int().min(1).max(100000).optional(),
  passThreshold: z.number().gt(0.5).max(1).optional(),
}).strict()
const governanceVoteSchema = z.object({
  choice: z.enum(['for', 'against', 'abstain']),
}).strict()
const claimCreateSchema = z.object({
  claimText: z.string().trim().min(1).max(2000),
  revisionId: z.string().max(64).optional(),
  revisionNumber: z.number().int().positive().optional(),
  referenceIndex: z.number().int().min(0).optional(),
  evidenceUrls: z.array(urlValue).max(10).optional(),
}).strict()
const claimDecisionSchema = z.object({
  status: z.enum(['active', 'verified', 'disputed', 'retracted']),
  reason: z.string().trim().min(3).max(2000),
  evidenceUrls: z.array(urlValue).max(10).optional(),
}).strict()
const entityCreateSchema = z.object({
  type: z.enum(['concept', 'person', 'organization', 'event']),
  name: z.string().trim().min(1).max(200),
  slug: z.string().trim().max(120).optional(),
  description: z.string().trim().max(5000).optional(),
}).strict()
const entityUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).optional(),
}).strict()
const entityRelationCreateSchema = z.object({
  source: z.string().trim().min(1).max(120),
  target: z.string().trim().min(1).max(120),
  relationType: z.enum(['related', 'part_of', 'caused_by', 'preceded_by', 'followed_by', 'member_of', 'works_at', 'occurred_at', 'about']),
}).strict()
const entityDecideSchema = z.object({ status: z.enum(['accepted', 'rejected']) }).strict()
const entityLinkSchema = z.object({
  entity: z.string().trim().min(1).max(120),
  role: z.enum(['subject', 'mentions', 'related']).optional(),
}).strict()
const translationLinkWriteSchema = z.object({
  translationSlug: z.string().trim().min(1).max(160),
  language: z.string().trim().min(2).max(12).optional(),
}).strict()
const articleLanguageSchema = z.object({
  language: z.string().trim().min(2).max(12),
}).strict()
const archiveRequestSchema = z.object({
  revisionId: z.string().max(64).optional(),
  revisionNumber: z.number().int().positive().optional(),
  all: z.boolean().optional(),
}).strict()
const qualificationRequestSchema = z.object({
  topic: z.string().trim().min(1).max(120),
  note: z.string().trim().max(500).optional(),
}).strict()
const qualificationDecideSchema = z.object({
  topic: z.string().trim().min(1).max(120),
  status: z.enum(['approved', 'rejected', 'revoked']),
}).strict()
const qualificationRevokeAllSchema = z.object({
  reason: z.string().trim().max(500).optional(),
}).strict()
const digestSendSchema = z.object({ send: z.boolean().optional() }).strict()
const draftCitationSchema = z.object({
  text: z.string().max(200_000),
}).strict()
const aiProposalRequestSchema = z.object({
  kind: z.string().trim().min(1).max(30).optional(),
  type: z.string().trim().min(1).max(30).optional(),
  question: z.string().trim().max(500).optional(),
  q: z.string().trim().max(500).optional(),
  targetLanguage: z.string().trim().max(20).optional(),
  text: z.string().max(200_000).optional(),
  selection: z.string().max(200_000).optional(),
}).passthrough()
const aiProposalDecisionSchema = z.object({
  decision: z.enum(['accept', 'reject', 'withdraw', 'apply']),
  reason: z.string().trim().max(2000).optional(),
}).strict()
const knowledgeGapRequestSchema = z.object({
  topic: z.string().trim().min(1).max(120).optional(),
  articleSlug: z.string().trim().min(1).max(160).optional(),
}).strict()

export async function PATCH(request: NextRequest, context: { params: Promise<{ segments: string[] }> }) {
  try {
    assertSameOriginMutation(request)
    const { segments } = await context.params
    const auth = authenticatedApi(request)
    if (segments[0] === 'me' && segments[1] === 'notifications' && segments.length === 3) {
      const parsed = markReadSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The notification read state is invalid.', 400))
      const result = await auth.me.markNotificationRead(segments[2], parsed.data.read, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'profile' && segments.length === 2) {
      const parsed = profileUpdateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The profile update is invalid.', 400))
      const result = await auth.me.updateProfile(parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'collaborations' && segments.length === 3) {
      const parsed = collaborationSaveSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The workspace save is invalid.', 400))
      const result = await auth.me.saveCollaboration(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'relations' && segments.length === 3) {
      const parsed = relationDecideSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The relationship decision is invalid.', 400))
      const result = await auth.me.decideRelation(segments[2], parsed.data.status, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'bookmarks' && segments.length === 3) {
      const parsed = bookmarkUpdateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The bookmark update is invalid.', 400))
      const result = await auth.me.updateBookmark(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'communities' && segments[3] === 'members' && segments.length === 5) {
      const parsed = communityMemberRoleSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The member role update is invalid.', 400))
      const result = await auth.me.setCommunityMemberRole(segments[2], segments[4], parsed.data.role, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments.length === 3) {
      const parsed = learningPathUpdateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The learning path update is invalid.', 400))
      const result = await auth.me.updateLearningPath(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments[3] === 'items' && segments.length === 4) {
      const parsed = learningPathReorderSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The learning path reorder is invalid.', 400))
      const result = await auth.me.reorderLearningPathItems(segments[2], parsed.data.articleSlugs, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'entities' && segments.length === 3) {
      const parsed = entityUpdateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The entity update is invalid.', 400))
      const result = await auth.me.updateEntity(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'bookmark-collections' && segments.length === 3) {
      const parsed = bookmarkCollectionUpdateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The collection update is invalid.', 400))
      const result = await auth.me.updateBookmarkCollection(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    return apiError(new ApiClientError('The requested content resource does not exist.', 404))
  } catch (error) {
    return apiError(error)
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ segments: string[] }> }) {
  try {
    assertSameOriginMutation(request)
    const { segments } = await context.params
    const auth = authenticatedApi(request)
    if (segments[0] === 'certificates' && segments[1] === 'verify' && segments.length === 2) {
      const body = await requestJson(request) as { certificate?: unknown } | null
      const result = await publicApi.certificates.verify(body?.certificate ?? body, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'publications' && segments[1] === 'prepare' && segments.length === 2) {
      const input = preparePublicationRequestSchema.safeParse(await requestJson(request))
      if (!input.success) return apiError(new ApiClientError('The publication details are invalid.', 400))
      const result = await auth.publications.prepare(input.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'publications' && segments[2] === 'submission' && segments.length === 3) {
      const input = submitPublicationRequestSchema.safeParse(await requestJson(request))
      if (!input.success) return apiError(new ApiClientError('The submitted transaction details are invalid.', 400))
      const result = await auth.publications.submit(segments[1], input.data, request.signal)
      return NextResponse.json(result, { status: 200, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'api-keys' && segments.length === 2) {
      const body = await requestJson(request) as { name?: string; scopes?: string[]; rateLimitPerMinute?: number; expiresAt?: string } | null
      const result = await auth.me.createApiKey({
        name: typeof body?.name === 'string' ? body.name : '',
        scopes: Array.isArray(body?.scopes) ? body.scopes.filter((s): s is string => typeof s === 'string') : undefined,
        rateLimitPerMinute: typeof body?.rateLimitPerMinute === 'number' ? body.rateLimitPerMinute : undefined,
        expiresAt: typeof body?.expiresAt === 'string' ? body.expiresAt : undefined,
      }, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'contributor-link' && segments.length === 2) {
      const input = contributorLinkSchema.safeParse(await requestJson(request))
      if (!input.success) return apiError(new ApiClientError('The contributor link request is invalid.', 400))
      const result = await auth.me.linkContributor(input.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'contributor' && segments.length === 2) {
      const input = contributorCreateSchema.safeParse(await requestJson(request))
      if (!input.success) return apiError(new ApiClientError('The contributor profile is invalid.', 400))
      const result = await auth.me.createContributor(input.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'review-requests' && segments.length === 4) {
      const result = await auth.me.requestReview(segments[2], request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'review-requests' && segments[3] === 'reviews' && segments.length === 4) {
      const parsed = reviewSubmitSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The review submission is invalid.', 400))
      const result = await auth.me.submitReview(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'discussions' && segments.length === 4) {
      const parsed = discussionCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The discussion post is invalid.', 400))
      const result = await auth.me.createDiscussion(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'discussions' && segments[3] === 'reports' && segments.length === 4) {
      const parsed = discussionReportSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The report is invalid.', 400))
      const result = await auth.me.reportDiscussion(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'drafts' && segments[3] === 'check-references' && segments.length === 4) {
      const result = await auth.me.checkDraftReferences(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'sources' && segments[4] === 'recheck' && segments.length === 5) {
      const result = await auth.me.recheckArticleSources(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'relations' && segments.length === 4) {
      const parsed = relationProposeSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The relationship proposal is invalid.', 400))
      const result = await auth.me.proposeRelation(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'collaborations' && segments.length === 4) {
      const result = await auth.me.createCollaboration(segments[2], request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'collaborations' && segments.length === 4) {
      const action = segments[3]
      if (action === 'invitations') {
        const parsed = collaborationInviteSchema.safeParse(await requestJson(request))
        if (!parsed.success) return apiError(new ApiClientError('The invitation is invalid.', 400))
        const result = await auth.me.inviteCollaborator(segments[2], parsed.data, request.signal)
        return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (action === 'join') {
        const result = await auth.me.joinCollaboration(segments[2], request.signal)
        return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (action === 'submit') {
        const parsed = collaborationSubmitSchema.safeParse(await requestJson(request))
        if (!parsed.success) return apiError(new ApiClientError('The submission is invalid.', 400))
        const result = await auth.me.submitCollaboration(segments[2], parsed.data, request.signal)
        return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (action === 'close') {
        const result = await auth.me.closeCollaboration(segments[2], request.signal)
        return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
      }
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'proposals' && segments.length === 4) {
      const parsed = proposalCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The edit proposal is invalid.', 400))
      const result = await auth.me.createProposal(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'proposals' && segments[3] === 'reviews' && segments.length === 4) {
      const parsed = proposalReviewSubmitSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The proposal review is invalid.', 400))
      const result = await auth.me.submitProposalReview(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'proposals' && segments[3] === 'withdraw' && segments.length === 4) {
      const result = await auth.me.withdrawProposal(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'proposals' && segments[3] === 'merge' && segments.length === 4) {
      const parsed = proposalMergeSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The merge request is invalid.', 400))
      const result = await auth.me.mergeProposal(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'disputes' && segments.length === 4) {
      const parsed = disputeReportSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The dispute report is invalid.', 400))
      const result = await auth.me.reportDispute(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'disputes' && segments[3] === 'withdraw' && segments.length === 4) {
      const result = await auth.me.withdrawDispute(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'disputes' && segments[3] === 'resolve' && segments.length === 4) {
      const parsed = disputeResolveSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The dispute resolution is invalid.', 400))
      const result = await auth.me.resolveDispute(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'retractions' && segments.length === 4) {
      const parsed = retractionCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The retraction request is invalid.', 400))
      const result = await auth.me.retractArticle(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'retractions' && segments[3] === 'withdraw' && segments.length === 4) {
      const result = await auth.me.withdrawRetraction(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'discussions' && segments[3] === 'moderation' && segments.length === 4) {
      const parsed = moderationActionSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The moderation action is invalid.', 400))
      const result = await auth.me.moderateDiscussion(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'discussion-reports' && (segments[3] === 'resolve' || segments[3] === 'dismiss') && segments.length === 4) {
      const parsed = reportNoteSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The report decision is invalid.', 400))
      const result = segments[3] === 'resolve'
        ? await auth.me.resolveDiscussionReport(segments[2], parsed.data, request.signal)
        : await auth.me.dismissDiscussionReport(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'communities' && segments.length === 2) {
      const parsed = communityCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The community is invalid.', 400))
      const result = await auth.me.createCommunity(parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'communities' && segments.length === 4) {
      const action = segments[3]
      if (action === 'join' || action === 'leave') {
        const result = action === 'join'
          ? await auth.me.joinCommunity(segments[2], request.signal)
          : await auth.me.leaveCommunity(segments[2], request.signal)
        return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (action === 'articles') {
        const parsed = communityArticleAddSchema.safeParse(await requestJson(request))
        if (!parsed.success) return apiError(new ApiClientError('The community article is invalid.', 400))
        const result = await auth.me.addCommunityArticle(segments[2], parsed.data.articleSlug, request.signal)
        return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
      }
    }
    if (segments[0] === 'me' && segments[1] === 'communities' && segments.length === 6 && segments[3] === 'articles') {
      const articleSlug = segments[4]
      if (segments[5] === 'review-flag') {
        const result = await auth.me.flagCommunityArticle(segments[2], articleSlug, request.signal)
        return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (segments[5] === 'review') {
        const parsed = communityReviewSchema.safeParse(await requestJson(request))
        if (!parsed.success) return apiError(new ApiClientError('The community review is invalid.', 400))
        const result = await auth.me.reviewCommunityArticle(segments[2], articleSlug, parsed.data, request.signal)
        return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
      }
    }
    if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments.length === 2) {
      const parsed = learningPathCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The learning path is invalid.', 400))
      const result = await auth.me.createLearningPath(parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments.length === 4 && segments[3] === 'items') {
      const parsed = learningPathItemSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The learning path item is invalid.', 400))
      const result = await auth.me.addLearningPathItem(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments.length === 5 && segments[3] === 'progress') {
      const parsed = progressSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The progress update is invalid.', 400))
      const result = await auth.me.completeLearningPathItem(segments[2], segments[4], parsed.data.completed !== false, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'governance' && segments[2] === 'proposals' && segments.length === 3) {
      const parsed = governanceCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The governance proposal is invalid.', 400))
      const result = await auth.me.createGovernanceProposal(parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'governance' && segments[2] === 'proposals' && segments.length === 5) {
      const action = segments[4]
      if (action === 'votes') {
        const parsed = governanceVoteSchema.safeParse(await requestJson(request))
        if (!parsed.success) return apiError(new ApiClientError('The vote is invalid.', 400))
        const result = await auth.me.voteGovernanceProposal(segments[3], parsed.data.choice, request.signal)
        return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (action === 'withdraw') {
        const result = await auth.me.withdrawGovernanceProposal(segments[3], request.signal)
        return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
      }
      if (action === 'close') {
        const result = await auth.me.closeGovernanceProposal(segments[3], request.signal)
        return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
      }
    }
    if (segments[0] === 'articles' && segments[2] === 'view' && segments.length === 3) {
      const result = await publicApi.articles.recordView(segments[1], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'digest' && segments.length === 2) {
      const parsed = digestSendSchema.safeParse(await requestJson(request).catch(() => ({})))
      if (!parsed.success) return apiError(new ApiClientError('The digest request is invalid.', 400))
      const result = await auth.me.digest({ send: parsed.data.send === true, signal: request.signal })
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'reviewer-qualifications' && segments.length === 2) {
      const parsed = qualificationRequestSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The qualification request is invalid.', 400))
      const result = await auth.me.requestQualification(parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'reviewer-qualifications' && segments[2] === 'decisions' && segments.length === 4) {
      const parsed = qualificationDecideSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The qualification decision is invalid.', 400))
      const result = await auth.me.decideQualification(segments[3], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'reviewer-qualifications' && segments[3] === 'revoke-all' && segments.length === 4) {
      const parsed = qualificationRevokeAllSchema.safeParse(await requestJson(request).catch(() => ({})))
      if (!parsed.success) return apiError(new ApiClientError('The revocation request is invalid.', 400))
      const result = await auth.me.revokeAllQualifications(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'claims' && segments.length === 4) {
      const parsed = claimCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The claim is invalid.', 400))
      const result = await auth.me.createClaim(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'claims' && segments[3] === 'decide' && segments.length === 4) {
      const parsed = claimDecisionSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The claim decision is invalid.', 400))
      const result = await auth.me.decideClaim(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'entities' && segments.length === 2) {
      const parsed = entityCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The entity is invalid.', 400))
      const result = await auth.me.createEntity(parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'entity-relations' && segments.length === 2) {
      const parsed = entityRelationCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The entity relationship is invalid.', 400))
      const result = await auth.me.proposeEntityRelation(parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'entity-relations' && segments[3] === 'decide' && segments.length === 4) {
      const parsed = entityDecideSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The relationship decision is invalid.', 400))
      const result = await auth.me.decideEntityRelation(segments[2], parsed.data.status, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'entities' && segments.length === 4) {
      const parsed = entityLinkSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The entity link is invalid.', 400))
      const result = await auth.me.linkArticleEntity(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'translations' && segments.length === 4) {
      const parsed = translationLinkWriteSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The translation link is invalid.', 400))
      const result = await auth.me.linkTranslation(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'archive' && segments.length === 4) {
      const parsed = archiveRequestSchema.safeParse(await requestJson(request).catch(() => ({})))
      if (!parsed.success) return apiError(new ApiClientError('The archive request is invalid.', 400))
      const result = await auth.me.archiveArticle(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'drafts' && segments[3] === 'citation-suggestions' && segments.length === 4) {
      const parsed = draftCitationSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The citation request is invalid.', 400))
      const result = await auth.me.draftCitationSuggestions(segments[2], parsed.data.text, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'drafts' && segments[3] === 'ai' && segments.length === 5) {
      const parsed = aiProposalRequestSchema.safeParse(await requestJson(request).catch(() => ({})))
      if (!parsed.success) return apiError(new ApiClientError('The AI proposal request is invalid.', 400))
      const result = await auth.me.draftAiProposal(segments[2], { kind: segments[4], ...parsed.data }, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'ai' && segments.length === 5) {
      const parsed = aiProposalRequestSchema.safeParse(await requestJson(request).catch(() => ({})))
      if (!parsed.success) return apiError(new ApiClientError('The AI proposal request is invalid.', 400))
      const result = await auth.me.articleAiProposal(segments[2], { kind: segments[4], ...parsed.data }, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'knowledge-gaps' && segments.length === 2) {
      const parsed = knowledgeGapRequestSchema.safeParse(await requestJson(request).catch(() => ({})))
      if (!parsed.success) return apiError(new ApiClientError('The knowledge-gap analysis request is invalid.', 400))
      const result = await auth.me.knowledgeGapAnalysis(parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'ai-proposals' && segments[3] === 'decision' && segments.length === 4) {
      const parsed = aiProposalDecisionSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The AI proposal decision is invalid.', 400))
      const result = await auth.me.decideAiProposal(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] !== 'me' || segments[1] !== 'notifications' || segments[2] !== 'read-all' || segments.length !== 3) return apiError(new ApiClientError('The requested content resource does not exist.', 404))
    const result = await auth.me.markAllNotificationsRead(request.signal)
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return apiError(error)
  }
}

export async function PUT(request: NextRequest, context: { params: Promise<{ segments: string[] }> }) {
  try {
    assertSameOriginMutation(request)
    const { segments } = await context.params
    const auth = authenticatedApi(request)
    if (segments[0] === 'me' && segments[1] === 'drafts' && segments.length === 3) {
      const parsed = draftWriteSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The draft is invalid.', 400))
      const result = await auth.me.saveDraft(segments[2], parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'bookmarks' && segments.length === 2) {
      const parsed = bookmarkWriteSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The bookmark is invalid.', 400))
      const result = await auth.me.addBookmark(parsed.data.articleSlug, { collectionId: parsed.data.collectionId, signal: request.signal })
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'bookmark-collections' && segments.length === 2) {
      const parsed = bookmarkCollectionCreateSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The collection is invalid.', 400))
      const result = await auth.me.createBookmarkCollection(parsed.data, request.signal)
      return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'followed-topics' && segments.length === 3) {
      const parsed = topicFollowSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The topic follow update is invalid.', 400))
      const result = await auth.me.followTopic(segments[2], parsed.data.following, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'preferences' && segments.length === 2) {
      const parsed = preferencesWriteSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The preferences are invalid.', 400))
      const result = await auth.me.setPreferences(parsed.data, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'follows' && segments[2] === 'articles' && segments.length === 4) {
      const result = await auth.me.followArticle(segments[3], true, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'follows' && segments[2] === 'contributors' && segments.length === 4) {
      const result = await auth.me.followContributor(segments[3], true, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'language' && segments.length === 4) {
      const parsed = articleLanguageSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The language tag is invalid.', 400))
      const result = await auth.me.setArticleLanguage(segments[2], parsed.data.language, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    return apiError(new ApiClientError('The requested content resource does not exist.', 404))
  } catch (error) {
    return apiError(error)
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ segments: string[] }> }) {
  try {
    assertSameOriginMutation(request)
    const { segments } = await context.params
    const auth = authenticatedApi(request)
    if (segments[0] === 'me' && segments[1] === 'drafts' && segments.length === 3) {
      const result = await auth.me.deleteDraft(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'bookmarks' && segments.length === 3) {
      const result = await auth.me.removeBookmark(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'bookmark-collections' && segments.length === 3) {
      const result = await auth.me.deleteBookmarkCollection(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'discussions' && segments.length === 3) {
      const result = await auth.me.deleteDiscussion(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'api-keys' && segments.length === 3) {
      const result = await auth.me.revokeApiKey(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'communities' && segments[3] === 'members' && segments.length === 5) {
      const result = await auth.me.removeCommunityMember(segments[2], segments[4], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'communities' && segments[3] === 'articles' && segments.length === 5) {
      const result = await auth.me.removeCommunityArticle(segments[2], segments[4], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments.length === 5 && segments[3] === 'items') {
      const result = await auth.me.removeLearningPathItem(segments[2], segments[4], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'learning-paths' && segments.length === 5 && segments[3] === 'progress') {
      const result = await auth.me.completeLearningPathItem(segments[2], segments[4], false, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'collaborations' && segments[3] === 'members' && segments.length === 5) {
      const result = await auth.me.removeCollaborator(segments[2], segments[4], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'follows' && segments[2] === 'articles' && segments.length === 4) {
      const result = await auth.me.followArticle(segments[3], false, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'follows' && segments[2] === 'contributors' && segments.length === 4) {
      const result = await auth.me.followContributor(segments[3], false, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'claims' && segments.length === 3) {
      const result = await auth.me.deleteClaim(segments[2], request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'entities' && segments.length === 4) {
      const parsed = entityLinkSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The entity unlink is invalid.', 400))
      const result = await auth.me.unlinkArticleEntity(segments[2], { entity: parsed.data.entity }, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (segments[0] === 'me' && segments[1] === 'articles' && segments[3] === 'translations' && segments.length === 4) {
      const parsed = translationLinkWriteSchema.safeParse(await requestJson(request))
      if (!parsed.success) return apiError(new ApiClientError('The translation unlink is invalid.', 400))
      const result = await auth.me.unlinkTranslation(segments[2], { translationSlug: parsed.data.translationSlug }, request.signal)
      return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    return apiError(new ApiClientError('The requested content resource does not exist.', 404))
  } catch (error) {
    return apiError(error)
  }
}
