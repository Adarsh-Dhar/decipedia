import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { generateKeyPairSync } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { SignJWT } from 'jose'
import { createApiServer } from '../src/app.mjs'
import { createSupabaseJwtVerifier } from '../src/auth/supabase-jwt.mjs'

const issuer = 'http://127.0.0.1:9000/auth/v1'
const audience = 'authenticated'
const userId = '83e5f63c-0f86-4f86-9da3-33f0e6ba4559'
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const { privateKey: forgedPrivateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const publicJwk = { ...publicKey.export({ format: 'jwk' }), alg: 'ES256', use: 'sig', kid: 'unit-test-key' }
let jwksServer
let apiServer
let baseUrl
let sign

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return `http://127.0.0.1:${server.address().port}`
}

async function issueToken(overrides = {}) {
  const issuedAt = Math.floor(Date.now() / 1000)
  const payload = {
    iss: issuer,
    aud: audience,
    sub: userId,
    role: 'authenticated',
    iat: issuedAt,
    exp: issuedAt + 300,
    ...overrides,
  }
  const { iss, aud, sub, iat, exp, ...claims } = payload
  let jwt = new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: 'unit-test-key', typ: 'JWT' })
  if (iss !== undefined) jwt = jwt.setIssuer(iss)
  if (aud !== undefined) jwt = jwt.setAudience(aud)
  if (sub !== undefined) jwt = jwt.setSubject(sub)
  if (iat !== undefined) jwt = jwt.setIssuedAt(iat)
  if (exp !== undefined) jwt = jwt.setExpirationTime(exp)
  return jwt.sign(privateKey)
}

before(async () => {
  jwksServer = createHttpServer((request, response) => {
    if (request.url !== '/auth/v1/.well-known/jwks.json') {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' })
    response.end(JSON.stringify({ keys: [publicJwk] }))
  })
  const jwksBase = await listen(jwksServer)
  const verifier = createSupabaseJwtVerifier({
    jwksUrl: `${jwksBase}/auth/v1/.well-known/jwks.json`,
    issuer,
    audience,
  })
  apiServer = createApiServer({ verifyAccessToken: verifier, allowedOrigins: ['http://localhost:3000'] })
  baseUrl = await listen(apiServer)
  sign = issueToken
})

after(async () => {
  for (const server of [apiServer, jwksServer]) {
    if (server?.listening) await new Promise((resolve) => server.close(resolve))
  }
})

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options)
}

async function assertUnauthorized(path, options = {}) {
  const response = await request(path, options)
  assert.equal(response.status, 401, `${options.method || 'GET'} ${path} should reject an unauthenticated request`)
  assert.equal((await response.json()).error.code, 'UNAUTHORIZED')
}

describe('Supabase ES256 access-token verification', () => {
  it('serves a public backend status document', async () => {
    const response = await request('/')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      service: 'decipedia-backend',
      status: 'ok',
      version: '0.1.0',
      endpoints: { health: '/v1/health', currentUser: '/v1/me' },
    })
  })

  it('serves a public health response without authentication', async () => {
    const response = await request('/v1/health')
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.status, 'ok')
    assert.equal(body.version, '0.1.0')
    assert.match(body.timestamp, /^\d{4}-\d{2}-\d{2}T/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
  })

  it('accepts a valid authenticated token and uses its verified subject', async () => {
    const token = await sign()
    const response = await request('/v1/me?userId=00000000-0000-4000-8000-000000000000', {
      headers: { Authorization: `Bearer ${token}` },
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      user: { id: userId, username: null, displayName: null, walletAddress: null },
    })
  })

  it('rejects missing, malformed, and invalid-signature tokens', async () => {
    await assertUnauthorized('/v1/me')
    await assertUnauthorized('/v1/me', { headers: { Authorization: 'Basic abc' } })
    await assertUnauthorized('/v1/me', { headers: { Authorization: 'Bearer not-a-jwt' } })

    const forgedToken = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', kid: 'unit-test-key', typ: 'JWT' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(forgedPrivateKey)
    await assertUnauthorized('/v1/me', { headers: { Authorization: `Bearer ${forgedToken}` } })
  })

  it('rejects expired tokens, wrong issuer or audience, malformed subjects, and non-authenticated roles', async () => {
    const issuedAt = Math.floor(Date.now() / 1000)
    const invalidTokens = [
      await sign({ exp: issuedAt - 1 }),
      await sign({ iss: 'https://attacker.invalid/auth/v1' }),
      await sign({ aud: 'anon' }),
      await sign({ sub: 'not-a-user-id' }),
      await sign({ role: 'anon' }),
    ]
    for (const token of invalidTokens) {
      await assertUnauthorized('/v1/me', { headers: { Authorization: `Bearer ${token}` } })
    }
  })

  it('rejects a token issued in the future', async () => {
    const futureIssuedAt = Math.floor(Date.now() / 1000) + 60
    const token = await sign({ iat: futureIssuedAt })
    await assertUnauthorized('/v1/me', {
      headers: { Authorization: `Bearer ${token}` },
    })
  })

  it('rejects a token that is not active yet', async () => {
    const token = await sign({ nbf: Math.floor(Date.now() / 1000) + 60 })
    await assertUnauthorized('/v1/me', {
      headers: { Authorization: `Bearer ${token}` },
    })
  })

  it('requires verified authentication on every private contract route', async () => {
    const implemented = [
      ['GET', '/v1/me/contributions'],
      ['GET', '/v1/me/notifications'],
      ['PATCH', '/v1/me/notifications/83e5f63c-0f86-4f86-9da3-33f0e6ba4559'],
      ['POST', '/v1/me/notifications/read-all'],
    ]
    for (const [method, path] of implemented) {
      await assertUnauthorized(path, { method })
      const token = await sign()
      const response = await request(path, { method, headers: { Authorization: `Bearer ${token}` } })
      assert.equal(response.status, 503, `${method} ${path} should pass auth before reporting the missing content database`)
    }
  })

  it('keeps the unimplemented publication workflow behind authentication', async () => {
    const routes = [
      ['POST', '/v1/publications/prepare'],
      ['POST', '/v1/publications/p-123/submission'],
      ['GET', '/v1/publications/p-123'],
    ]
    for (const [method, path] of routes) {
      await assertUnauthorized(path, { method })
      const token = await sign()
      const response = await request(path, { method, headers: { Authorization: `Bearer ${token}` } })
      assert.equal(response.status, 501, `${method} ${path} should pass auth before the unimplemented data handler`)
    }
  })

  it('rejects origins not on the explicit CORS allowlist', async () => {
    const response = await request('/v1/health', { headers: { Origin: 'https://attacker.invalid' } })
    assert.equal(response.status, 403)
    assert.equal((await response.json()).error.code, 'ORIGIN_NOT_ALLOWED')
  })
})
