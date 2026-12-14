import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { badRequest, forbidden, notFound, tooManyRequests } from '../http.mjs'
import { iso } from '../http.mjs'
import {
  getApiKeyByHash,
  hitApiKeyWindow,
  insertApiKey,
  listApiKeys,
  revokeApiKey,
  touchApiKeyLastUsed,
} from '../repositories/api-key-repository.mjs'

// API keys for the public developer API. The raw key (`dcp_live_` + 64 hex
// chars) is returned exactly once at creation; only its SHA-256 hash, a short
// display prefix and metadata are stored.

export const API_KEY_SCOPES = Object.freeze([
  'read:articles',
  'read:topics',
  'read:search',
  'read:provenance',
  'export:content',
])

const KEY_PATTERN = /^dcp_live_[0-9a-f]{64}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_EXPIRY_DAYS = 3650

function hashKey(raw) {
  return createHash('sha256').update(raw, 'utf8').digest('hex')
}

function toPublic(row) {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: row.scopes || [],
    rateLimitPerMinute: row.rateLimitPerMinute,
    expiresAt: row.expiresAt ? iso(row.expiresAt) : null,
    createdAt: row.createdAt ? iso(row.createdAt) : null,
    lastUsedAt: row.lastUsedAt ? iso(row.lastUsedAt) : null,
    revokedAt: row.revokedAt ? iso(row.revokedAt) : null,
    status: row.revokedAt ? 'revoked' : (row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now() ? 'expired' : 'active'),
  }
}

function cleanName(value) {
  const name = String(value || '').trim()
  if (!name || name.length > 80) throw badRequest('name must be 1-80 characters.')
  return name
}

function cleanScopes(value) {
  if (value === undefined) return ['read:articles']
  if (!Array.isArray(value)) throw badRequest('scopes must be an array.')
  const scopes = [...new Set(value.map((scope) => String(scope).trim()))]
  for (const scope of scopes) {
    if (!API_KEY_SCOPES.includes(scope)) throw badRequest(`Unknown scope "${scope}". Allowed: ${API_KEY_SCOPES.join(', ')}.`)
  }
  if (!scopes.length) throw badRequest('At least one scope is required.')
  return scopes
}

function cleanRateLimit(value) {
  if (value === undefined || value === null) return 120
  const limit = Number(value)
  if (!Number.isInteger(limit) || limit < 1 || limit > 6000) {
    throw badRequest('rateLimitPerMinute must be an integer between 1 and 6000.')
  }
  return limit
}

function cleanExpiresAt(value) {
  if (value === undefined || value === null || value === '') return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw badRequest('expiresAt must be an ISO date.')
  if (date.getTime() <= Date.now()) throw badRequest('expiresAt must be in the future.')
  if (date.getTime() > Date.now() + MAX_EXPIRY_DAYS * 86_400_000) throw badRequest(`expiresAt may be at most ${MAX_EXPIRY_DAYS} days out.`)
  return date
}

export function createApiKeyService(db) {
  return {
    API_KEY_SCOPES,

    // Wallet-authenticated management (under /v1/me/api-keys).
    async createKey(ownerAddress, input = {}) {
      const name = cleanName(input.name)
      const scopes = cleanScopes(input.scopes)
      const rateLimitPerMinute = cleanRateLimit(input.rateLimitPerMinute)
      const expiresAt = cleanExpiresAt(input.expiresAt)
      const rawKey = `dcp_live_${randomBytes(32).toString('hex')}`
      const keyHash = hashKey(rawKey)
      const row = await insertApiKey(db, {
        ownerAddress,
        name,
        keyPrefix: rawKey.slice(0, 16),
        keyHash,
        scopes,
        rateLimitPerMinute,
        expiresAt,
      })
      // The plaintext key is returned here and never again.
      return { apiKey: toPublic(row), key: rawKey }
    },

    async listKeys(ownerAddress) {
      const rows = await listApiKeys(db, ownerAddress)
      return { items: rows.map(toPublic) }
    },

    async revokeKey(ownerAddress, rawId) {
      const id = String(rawId || '')
      if (!UUID_PATTERN.test(id)) throw notFound('The requested API key does not exist.')
      const revoked = await revokeApiKey(db, id, ownerAddress)
      if (!revoked) throw notFound('The requested API key does not exist or is already revoked.')
      return { id, revoked: true }
    },

    // Developer-API authentication: resolves a raw bearer token to a live key.
    // Returns null for unknown/revoked/expired keys; callers map that to 401.
    async validateKey(rawToken) {
      const token = String(rawToken || '').trim()
      if (!KEY_PATTERN.test(token)) return null
      const row = await getApiKeyByHash(db, hashKey(token))
      if (!row || row.revokedAt) return null
      if (row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now()) return null
      return {
        id: row.id,
        ownerAddress: row.ownerAddress,
        name: row.name,
        keyPrefix: row.keyPrefix,
        scopes: row.scopes || [],
        rateLimitPerMinute: row.rateLimitPerMinute,
      }
    },

    hasScope(apiKey, scope) {
      return Boolean(apiKey?.scopes?.includes(scope))
    },

    requireScope(apiKey, scope) {
      if (!this.hasScope(apiKey, scope)) {
        throw forbidden(`This API key lacks the "${scope}" scope.`)
      }
    },

    async touchLastUsed(apiKey) {
      if (apiKey?.id) await touchApiKeyLastUsed(db, apiKey.id)
    },

    // DB-backed fixed-window rate limit (1-minute windows). Throws 429 with
    // retryAfter seconds; returns the remaining count + reset epoch for headers.
    async enforceRateLimit(apiKey) {
      const limit = apiKey?.rateLimitPerMinute ?? 120
      const now = Date.now()
      const windowStart = new Date(Math.floor(now / 60_000) * 60_000)
      const count = await hitApiKeyWindow(db, apiKey.id, windowStart, limit)
      const remaining = Math.max(0, limit - count)
      const resetAt = Math.floor((windowStart.getTime() + 60_000) / 1000)
      if (count > limit) {
        const error = tooManyRequests('This API key has exceeded its rate limit.')
        error.details = { retryAfter: Math.max(1, resetAt - Math.floor(now / 1000)) }
        throw error
      }
      return {
        limit,
        remaining,
        resetAt,
        headers: {
          'X-RateLimit-Limit': String(limit),
          'X-RateLimit-Remaining': String(remaining),
          'X-RateLimit-Reset': String(resetAt),
        },
      }
    },

    // Constant-time comparison helper kept for future key-rotation flows.
    keysEqual(a, b) {
      const ba = Buffer.from(String(a || ''), 'utf8')
      const bb = Buffer.from(String(b || ''), 'utf8')
      return ba.length === bb.length && timingSafeEqual(ba, bb)
    },
  }
}

