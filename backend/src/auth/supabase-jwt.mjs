import { createRemoteJWKSet, jwtVerify } from 'jose'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export class InvalidAccessTokenError extends Error {
  constructor() {
    super('The access token is invalid.')
    this.name = 'InvalidAccessTokenError'
  }
}

export class JwksUnavailableError extends Error {
  constructor() {
    super('The signing-key service is unavailable.')
    this.name = 'JwksUnavailableError'
  }
}

export function createSupabaseJwtVerifier({ jwksUrl, issuer, audience }) {
  const parsedJwksUrl = new URL(jwksUrl)
  if (parsedJwksUrl.protocol !== 'https:' && parsedJwksUrl.hostname !== '127.0.0.1' && parsedJwksUrl.hostname !== 'localhost') {
    throw new Error('The Supabase JWKS URL must use HTTPS.')
  }
  if (!issuer || !audience) throw new Error('Supabase JWT issuer and audience are required.')

  const getKey = createRemoteJWKSet(parsedJwksUrl, { timeoutDuration: 5_000, cooldownDuration: 30_000 })

  return async function verifySupabaseAccessToken(token) {
    try {
      const { payload } = await jwtVerify(token, getKey, {
        algorithms: ['ES256'],
        issuer,
        audience,
        requiredClaims: ['iss', 'sub', 'aud', 'exp', 'iat', 'role'],
        clockTolerance: 5,
      })

      const now = Math.floor(Date.now() / 1000)
      if (
        typeof payload.sub !== 'string' ||
        !UUID_PATTERN.test(payload.sub) ||
        payload.role !== 'authenticated' ||
        typeof payload.iat !== 'number' ||
        typeof payload.exp !== 'number' ||
        payload.iat > now + 5 ||
        payload.exp <= payload.iat
      ) {
        throw new InvalidAccessTokenError()
      }

      return Object.freeze({ userId: payload.sub, role: payload.role })
    } catch (error) {
      if (error instanceof InvalidAccessTokenError) throw error
      if (error instanceof TypeError || error?.name === 'JWKSTimeout') throw new JwksUnavailableError()
      throw new InvalidAccessTokenError()
    }
  }
}
