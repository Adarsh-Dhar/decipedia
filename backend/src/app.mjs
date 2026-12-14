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
import { createEmbedder } from './services/embedding-service.mjs'

const API_VERSION = '0.1.0'
const NO_STORE = { 'Cache-Control': 'no-store' }

const PUBLIC_ROUTES = [articleRoutes, topicRoutes, contributorRoutes, searchRoutes, revisionRoutes, activityRoutes, authRoutes, communityRoutes]
const PRIVATE_ROUTES = [meRoutes, publicationRoutes]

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
    services.disputes = createDisputeService(db, { notify })
  }

  async function dispatch(request, response, { method, pathname, searchParams, segments, identity, corsHeaders }) {
    if (!services) {
      throw serviceUnavailable('The content database is not configured.')
    }

    const ctx = { method, pathname, searchParams, segments, identity, request, db, services }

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

    try {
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

      await dispatch(request, response, { method, pathname, searchParams, segments, identity, corsHeaders })
    } catch (error) {
      if (error instanceof HttpError) {
        return json(response, error.status, { error: { code: error.code, message: error.message } }, corsHeaders)
      }
      console.error('Unhandled API error:', error)
      return json(response, 500, { error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' } }, corsHeaders)
    }
  })
}
