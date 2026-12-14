import { createServer } from 'node:http'
import { InvalidAccessTokenError } from './auth/wallet-identity.mjs'
import { HttpError, serviceUnavailable } from './http.mjs'
import * as articleRoutes from './routes/articles.mjs'
import * as topicRoutes from './routes/topics.mjs'
import * as contributorRoutes from './routes/contributors.mjs'
import * as searchRoutes from './routes/search.mjs'
import * as revisionRoutes from './routes/revisions.mjs'
import * as activityRoutes from './routes/activity.mjs'
import * as authRoutes from './routes/auth.mjs'
import * as meRoutes from './routes/me.mjs'
import * as publicationRoutes from './routes/publications.mjs'
import * as communityRoutes from './routes/community.mjs'
import * as certificateRoutes from './routes/certificates.mjs'
import * as publicApiRoutes from './routes/public-api.mjs'
import * as roadmapRoutes from './routes/roadmap.mjs'
import { extractApiKeyToken } from './auth/api-key-auth.mjs'
import { createArticleService } from './services/article-service.mjs'
import { createTopicService } from './services/topic-service.mjs'
import { createContributorService } from './services/contributor-service.mjs'
import { createSearchService } from './services/search-service.mjs'
import { createRevisionService } from './services/revision-service.mjs'
import { createActivityService } from './services/activity-service.mjs'
import { createNotificationService } from './services/notification-service.mjs'
import { createPublicationService } from './services/publication-service.mjs'
import { createAccountService } from './services/account-service.mjs'
import { createAuthService } from './services/auth-service.mjs'
import { createReviewService } from './services/review-service.mjs'
import { createReferenceService } from './services/reference-service.mjs'
import { createDiscussionService } from './services/discussion-service.mjs'
import { createRelationshipService } from './services/relationship-service.mjs'
import { createProvenanceService } from './services/provenance-service.mjs'
import { createProposalService } from './services/proposal-service.mjs'
import { createDisputeService } from './services/dispute-service.mjs'
import { createCollaborationService } from './services/collaboration-service.mjs'
import { createAttributionCertificateService } from './services/attribution-certificate-service.mjs'
import { createApiKeyService } from './services/api-key-service.mjs'
import { createExportService } from './services/export-service.mjs'
import { createEmbedder } from './services/embedding-service.mjs'
import { createCommunityService } from './services/community-service.mjs'
import { createLearningPathService } from './services/learning-path-service.mjs'
import { createGovernanceService } from './services/governance-service.mjs'
import { createClaimService } from './services/claim-service.mjs'
import { createTransparencyService } from './services/transparency-service.mjs'
import { createEntityService } from './services/entity-service.mjs'
import { createFollowService } from './services/follow-service.mjs'
import { createAnalyticsService } from './services/analytics-service.mjs'
import { createArchiveService } from './services/archive-service.mjs'
import { createTranslationService } from './services/translation-service.mjs'
import { createAiService } from './services/ai-service.mjs'
import { createQualificationService } from './services/qualification-service.mjs'
import * as trustRoutes from './routes/trust.mjs'
import * as entityRoutes from './routes/entities.mjs'
import * as aiRoutes from './routes/ai.mjs'

const API_VERSION = '0.1.0'
const NO_STORE = { 'Cache-Control': 'no-store' }

const PUBLIC_ROUTES = [articleRoutes, topicRoutes, contributorRoutes, searchRoutes, revisionRoutes, activityRoutes, authRoutes, communityRoutes, certificateRoutes, roadmapRoutes, trustRoutes, entityRoutes, aiRoutes]
const PRIVATE_ROUTES = [meRoutes, publicationRoutes]
const DEVELOPER_ROUTES = [publicApiRoutes]

function json(response, status, body, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=63072000',
    ...NO_STORE,
    ...headers,
  })
  response.end(JSON.stringify(body))
}

function isPrivateNamespace(pathname) {
  return pathname === '/v1/me' || pathname.startsWith('/v1/me/') || pathname === '/v1/publications' || pathname.startsWith('/v1/publications/')
}

function isDeveloperNamespace(pathname) {
  return pathname === '/v1/public' || pathname.startsWith('/v1/public/')
}

export function createApiServer({ verifyAccessToken, allowedOrigins = [], db = null, publication = {}, auth = null }) {
  if (typeof verifyAccessToken !== 'function') throw new Error('A wallet access-token verifier is required.')
  const originAllowlist = new Set(allowedOrigins)

  const services = db
    ? {
        articles: createArticleService(db),
        topics: createTopicService(db),
        contributors: createContributorService(db),
        search: createSearchService(db, { embedder: createEmbedder() }),
        revisions: createRevisionService(db),
        activity: createActivityService(db),
        notifications: createNotificationService(db),
        account: createAccountService(db),
        publications: publication.chainId && publication.rpcUrl && publication.realmPath
          ? createPublicationService(db, publication)
          : null,
        auth: auth ? createAuthService(db, auth) : null,
      }
    : null

  if (services) {
    const notify = (params) => services.notifications.notify(params)
    services.reviews = createReviewService(db, { notify })
    services.references = createReferenceService(db)
    services.discussions = createDiscussionService(db, { notify })
    services.relationships = createRelationshipService(db)
    services.provenance = createProvenanceService(db, {
      explorerTransactionUrl: publication.explorerTransactionUrl || process.env.GNO_TX_EXPLORER_URL || null,
    })
    services.proposals = createProposalService(db, { notify })
    services.claims = createClaimService(db)
    services.disputes = createDisputeService(db, { notify, claims: services.claims })
    services.collaborations = createCollaborationService(db, { proposals: services.proposals })
    services.certificates = createAttributionCertificateService(db, {
      chainId: publication.chainId || null,
      realmPath: publication.realmPath || null,
    })
    services.apiKeys = createApiKeyService(db)
    services.exports = createExportService(db)
    services.communities = createCommunityService(db)
    services.learningPaths = createLearningPathService(db)
    services.governance = createGovernanceService(db)
    services.transparency = createTransparencyService(db)
    services.entities = createEntityService(db)
    services.follows = createFollowService(db, { notify })
    services.analytics = createAnalyticsService(db)
    services.archive = createArchiveService(db)
    services.translations = createTranslationService(db)
    services.ai = createAiService(db)
    services.qualifications = createQualificationService(db)
  }

  async function dispatch(request, response, { method, pathname, searchParams, segments, identity, corsHeaders, apiKey = null, developerHeaders = {} }) {
    if (!services) {
      throw serviceUnavailable('The content database is not configured.')
    }

    const ctx = { method, pathname, searchParams, segments, identity, request, db, services, apiKey, developerHeaders }
    const respondHeaders = { ...corsHeaders, ...developerHeaders }

    const sendRaw = (result) => {
      response.writeHead(result.status, {
        'Content-Type': result.raw.contentType,
        ...(result.headers?.['Content-Disposition'] ? { 'Content-Disposition': result.headers['Content-Disposition'] } : {}),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        ...respondHeaders,
        ...(result.headers || {}),
      })
      return response.end(result.raw.content)
    }

    if (isDeveloperNamespace(pathname)) {
      for (const route of DEVELOPER_ROUTES) {
        const matched = route.match(method, segments)
        if (!matched) continue
        if (matched.requiredScope) services.apiKeys.requireScope(apiKey, matched.requiredScope)
        const result = await route.handle(ctx, matched)
        if (result?.raw) return sendRaw(result)
        return json(response, result.status, result.body, { ...respondHeaders, ...(result?.headers || {}) })
      }
      return json(response, 404, { error: { code: 'NOT_FOUND', message: 'The requested API route does not exist.' } }, respondHeaders)
    }

    if (isPrivateNamespace(pathname)) {
      for (const route of PRIVATE_ROUTES) {
        const matched = route.match(method, segments)
        if (matched) {
          const result = await route.handle(ctx, matched)
          if (result?.raw) {
            response.writeHead(result.status, {
              'Content-Type': result.raw.contentType,
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
              ...corsHeaders,
            })
            return response.end(result.raw.content)
          }
          return json(response, result.status, result.body, corsHeaders)
        }
      }
      return json(response, 404, { error: { code: 'NOT_FOUND', message: 'The requested API route does not exist.' } }, corsHeaders)
    }

    for (const route of PUBLIC_ROUTES) {
      const matched = route.match(method, segments)
      if (matched) {
        const result = await route.handle(ctx, matched)
        if (result?.raw) {
          response.writeHead(result.status, {
            'Content-Type': result.raw.contentType,
            ...(result.headers?.['Content-Disposition'] ? { 'Content-Disposition': result.headers['Content-Disposition'] } : {}),
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'no-store',
            ...corsHeaders,
          })
          return response.end(result.raw.content)
        }
        return json(response, result.status, result.body, { ...corsHeaders, ...(result?.headers || {}) })
      }
    }

    return json(response, 404, { error: { code: 'NOT_FOUND', message: 'The requested API route does not exist.' } }, corsHeaders)
  }

  return createServer(async (request, response) => {
    const origin = request.headers.origin
    const corsHeaders = origin && originAllowlist.has(origin)
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', Vary: 'Origin' }
      : {}

    if (origin && !originAllowlist.has(origin)) {
      return json(response, 403, { error: { code: 'ORIGIN_NOT_ALLOWED', message: 'This origin is not allowed.' } })
    }

    if (request.method === 'OPTIONS') {
      response.writeHead(204, { ...corsHeaders, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
      return response.end()
    }

    const method = request.method || 'GET'
    let url
    try {
      url = new URL(request.url ?? '/', 'http://localhost')
    } catch {
      return json(response, 400, { error: { code: 'INVALID_REQUEST', message: 'The request URL is invalid.' } }, corsHeaders)
    }
    const pathname = url.pathname
    const searchParams = url.searchParams
    const segments = pathname.split('/').filter(Boolean).slice(1)

    if (method === 'GET' && pathname === '/') {
      return json(response, 200, {
        service: 'decipedia-backend',
        status: 'ok',
        version: API_VERSION,
        endpoints: { health: '/v1/health', currentUser: '/v1/me' },
      }, corsHeaders)
    }

    if (method === 'GET' && pathname === '/v1/health') {
      return json(response, 200, { status: 'ok', version: API_VERSION, timestamp: new Date().toISOString() }, corsHeaders)
    }

    // Public verification key for attribution certificates — third parties can
    // check Ed25519 signatures without a Decipedia account.
    if (method === 'GET' && pathname === '/.well-known/decipedia-attribution-keys.json') {
      const keys = services?.certificates?.publicKeys() || { keys: [] }
      return json(response, 200, keys, { ...corsHeaders, 'Cache-Control': 'public, max-age=300' })
    }

    let identity = null
    if (isPrivateNamespace(pathname)) {
      const authorization = request.headers.authorization
      const match = typeof authorization === 'string' ? /^Bearer ([^\s]+)$/i.exec(authorization) : null
      if (!match) {
        return json(response, 401, { error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required.' } }, corsHeaders)
      }

      try {
        identity = await verifyAccessToken(match[1])
      } catch (error) {
        if (error instanceof InvalidAccessTokenError) {
          return json(response, 401, { error: { code: 'UNAUTHORIZED', message: 'The bearer token is invalid or expired.' } }, corsHeaders)
        }
        return json(response, 503, { error: { code: 'AUTH_UNAVAILABLE', message: 'Authentication is temporarily unavailable.' } }, corsHeaders)
      }
    }

    // Developer namespace: requires a `dcp_live_…` API key (never a wallet
    // session token). Invalid/revoked/expired keys get 401; scope failures
    // get 403 inside dispatch; rate limits get 429 here.
    let apiKey = null
    let developerHeaders = {}

    try {
      if (isDeveloperNamespace(pathname)) {
        const token = extractApiKeyToken(request)
        if (!token) {
          return json(response, 401, { error: { code: 'UNAUTHORIZED', message: 'A valid API key is required (Authorization: Bearer dcp_live_…).' } }, corsHeaders)
        }
        if (!services?.apiKeys) {
          return json(response, 503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'The developer API is not configured.' } }, corsHeaders)
        }
        apiKey = await services.apiKeys.validateKey(token)
        if (!apiKey) {
          return json(response, 401, { error: { code: 'UNAUTHORIZED', message: 'The API key is invalid, revoked or expired.' } }, corsHeaders)
        }
        try {
          const rate = await services.apiKeys.enforceRateLimit(apiKey)
          developerHeaders = rate.headers
        } catch (error) {
          if (error instanceof HttpError && error.status === 429) {
            return json(response, 429, { error: { code: error.code, message: error.message, details: error.details ?? null } }, {
              ...corsHeaders,
              ...(error.details?.retryAfter ? { 'Retry-After': String(error.details.retryAfter) } : {}),
            })
          }
          throw error
        }
        services.apiKeys.touchLastUsed(apiKey).catch((error) => {
          console.error('Failed to update API key last-used timestamp:', error)
        })
      }

      if (method === 'GET' && pathname === '/v1/me') {
        let user = { id: identity.userId, username: null, displayName: null, walletAddress: identity.walletAddress || null }
        if (services) {
          const contributor = await services.contributors.getByOwnerAddress(identity.walletAddress || identity.userId)
          if (contributor) {
            user = {
              id: identity.userId,
              username: contributor.username,
              displayName: contributor.name,
              walletAddress: contributor.walletAddress,
            }
          }
        }
        return json(response, 200, { user }, corsHeaders)
      }

      await dispatch(request, response, { method, pathname, searchParams, segments, identity, corsHeaders, apiKey, developerHeaders })
    } catch (error) {
      if (error instanceof HttpError) {
        return json(response, error.status, { error: { code: error.code, message: error.message, details: error.details ?? null } }, corsHeaders)
      }
      console.error('Unhandled API error:', error)
      return json(response, 500, { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } }, corsHeaders)
    }
  })
}
