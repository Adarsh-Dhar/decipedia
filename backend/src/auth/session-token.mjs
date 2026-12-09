import { createHmac, timingSafeEqual } from 'node:crypto'
import { InvalidAccessTokenError, normalizeWalletAddress } from './wallet-identity.mjs'

const AUDIENCE = 'decipedia-api'
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const b64u = (value) => Buffer.from(value).toString('base64url')
const mac = (secret, data) => createHmac('sha256', secret).update(data).digest()

function assertSecret(secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
    throw new Error('SESSION_SECRET must be at least 32 bytes.')
  }
}

export function issueSessionToken({ address, sessionId, secret, now = Date.now(), ttlSeconds = SESSION_TTL_SECONDS }) {
  assertSecret(secret)
  const iat = Math.floor(now / 1000)
  const body = b64u(JSON.stringify({ sub: address, sid: sessionId, aud: AUDIENCE, iat, exp: iat + ttlSeconds }))
  return { token: `${body}.${b64u(mac(secret, body))}`, expiresAt: new Date((iat + ttlSeconds) * 1000).toISOString() }
}

export function createSessionVerifier({ secret, isSessionActive = null, now = () => Date.now() }) {
  assertSecret(secret)
  return async function verifyAccessToken(token) {
    const parts = String(token).split('.')
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new InvalidAccessTokenError()
    const [body, signature] = parts
    const expected = mac(secret, body)
    const given = Buffer.from(signature, 'base64url')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new InvalidAccessTokenError()
    let claims
    try { claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { throw new InvalidAccessTokenError() }
    const address = normalizeWalletAddress(claims?.sub)
    if (!address || claims.aud !== AUDIENCE || !Number.isFinite(claims.exp) || claims.exp * 1000 <= now()) {
      throw new InvalidAccessTokenError()
    }
    if (isSessionActive) {
      if (typeof claims.sid !== 'string' || !UUID.test(claims.sid)) throw new InvalidAccessTokenError()
      if (!(await isSessionActive(claims.sid, address))) throw new InvalidAccessTokenError()
    }
    return { userId: address, walletAddress: address, role: 'wallet', sessionId: typeof claims.sid === 'string' ? claims.sid : null }
  }
}
