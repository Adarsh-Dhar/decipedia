import { createServer } from 'node:http'
import { InvalidAccessTokenError, JwksUnavailableError } from './auth/supabase-jwt.mjs'

const API_VERSION = '0.1.0'
const NO_STORE = { 'Cache-Control': 'no-store' }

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
  return ['/v1/me', '/v1/publications'].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

function isKnownUnimplementedRoute(method, pathname) {
  return (
    (method === 'GET' && ['/v1/me/contributions', '/v1/me/notifications'].includes(pathname)) ||
    (method === 'PATCH' && /^\/v1\/me\/notifications\/[^/]+$/.test(pathname) && pathname !== '/v1/me/notifications/read-all') ||
    (method === 'POST' && pathname === '/v1/me/notifications/read-all') ||
    (method === 'POST' && pathname === '/v1/publications/prepare') ||
    (method === 'POST' && /^\/v1\/publications\/[^/]+\/submission$/.test(pathname)) ||
    (method === 'GET' && /^\/v1\/publications\/[^/]+$/.test(pathname))
  )
}

export function createApiServer({ verifyAccessToken, allowedOrigins = [] }) {
  if (typeof verifyAccessToken !== 'function') throw new Error('A Supabase access-token verifier is required.')
  const originAllowlist = new Set(allowedOrigins)

  return createServer(async (request, response) => {
    const origin = request.headers.origin
    const corsHeaders = origin && originAllowlist.has(origin)
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS', Vary: 'Origin' }
      : {}

    if (origin && !originAllowlist.has(origin)) {
      return json(response, 403, { error: { code: 'ORIGIN_NOT_ALLOWED', message: 'This origin is not allowed.' } })
    }

    if (request.method === 'OPTIONS') {
      response.writeHead(204, { ...corsHeaders, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
      return response.end()
    }

    let pathname
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname
    } catch {
      return json(response, 400, { error: { code: 'INVALID_REQUEST', message: 'The request URL is invalid.' } }, corsHeaders)
    }

    if (request.method === 'GET' && pathname === '/') {
      return json(response, 200, {
        service: 'decipedia-backend',
        status: 'ok',
        version: API_VERSION,
        endpoints: { health: '/v1/health', currentUser: '/v1/me' },
      }, corsHeaders)
    }

    if (request.method === 'GET' && pathname === '/v1/health') {
      return json(response, 200, { status: 'ok', version: API_VERSION, timestamp: new Date().toISOString() }, corsHeaders)
    }

    let identity
    if (isPrivateNamespace(pathname)) {
      const authorization = request.headers.authorization
      const match = typeof authorization === 'string' ? /^Bearer ([^\s]+)$/i.exec(authorization) : null
      if (!match) {
        return json(response, 401, { error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required.' } }, corsHeaders)
      }

      try {
        identity = await verifyAccessToken(match[1])
      } catch (error) {
        if (error instanceof JwksUnavailableError) {
          return json(response, 503, { error: { code: 'AUTH_UNAVAILABLE', message: 'Authentication is temporarily unavailable.' } }, corsHeaders)
        }
        if (error instanceof InvalidAccessTokenError) {
          return json(response, 401, { error: { code: 'UNAUTHORIZED', message: 'The bearer token is invalid or expired.' } }, corsHeaders)
        }
        return json(response, 503, { error: { code: 'AUTH_UNAVAILABLE', message: 'Authentication is temporarily unavailable.' } }, corsHeaders)
      }
    }

    if (request.method === 'GET' && pathname === '/v1/me') {
      return json(response, 200, {
        user: {
          id: identity.userId,
          username: null,
          displayName: null,
          walletAddress: null,
        },
      }, corsHeaders)
    }

    if (isPrivateNamespace(pathname) && isKnownUnimplementedRoute(request.method, pathname)) {
      return json(response, 501, { error: { code: 'NOT_IMPLEMENTED', message: 'This authenticated data operation is not implemented yet.' } }, corsHeaders)
    }

    return json(response, 404, { error: { code: 'NOT_FOUND', message: 'The requested API route does not exist.' } }, corsHeaders)
  })
}
