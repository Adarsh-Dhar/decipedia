import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createApiServer } from '../src/app.mjs'
import { InvalidAccessTokenError } from '../src/auth/wallet-identity.mjs'
import { createSessionVerifier, issueSessionToken } from '../src/auth/session-token.mjs'

const SECRET = 'x'.repeat(48)
const WALLET = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj'

describe('session tokens', () => {
  it('round-trips a valid token', async () => {
    const { token } = issueSessionToken({ address: WALLET, secret: SECRET })
    const id = await createSessionVerifier({ secret: SECRET })(token)
    assert.equal(id.userId, WALLET)
    assert.equal(id.walletAddress, WALLET)
    assert.equal(id.role, 'wallet')
  })

  it('rejects a bare address, tampering, wrong secret and expiry', async () => {
    const verify = createSessionVerifier({ secret: SECRET })
    await assert.rejects(() => verify(WALLET), InvalidAccessTokenError)
    const { token } = issueSessionToken({ address: WALLET, secret: SECRET })
    const [body, sig] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ sub: 'g1' + 'q'.repeat(38), aud: 'decipedia-api', exp: 9999999999 })).toString('base64url')
    await assert.rejects(() => verify(`${forged}.${sig}`), InvalidAccessTokenError)
    await assert.rejects(() => verify(`${body}.${sig.slice(0, -2)}xx`), InvalidAccessTokenError)
    await assert.rejects(() => createSessionVerifier({ secret: 'y'.repeat(48) })(token), InvalidAccessTokenError)
    const old = issueSessionToken({ address: WALLET, secret: SECRET, now: 0, ttlSeconds: 10 }).token
    await assert.rejects(() => verify(old), InvalidAccessTokenError)
  })

  it('requires a secret of at least 32 bytes', () => {
    assert.throws(() => issueSessionToken({ address: WALLET, secret: 'short' }), /SESSION_SECRET/)
    assert.throws(() => createSessionVerifier({ secret: 'short' }), /SESSION_SECRET/)
  })
})

describe('API server', () => {
  it('rejects a raw wallet address as bearer token', async () => {
    const server = createApiServer({ verifyAccessToken: createSessionVerifier({ secret: SECRET }), db: null })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/me`, { headers: { Authorization: `Bearer ${WALLET}` } })
      assert.equal(res.status, 401)
    } finally { await new Promise((r) => server.close(r)) }
  })

  it('accepts a valid session token for /v1/me', async () => {
    const server = createApiServer({ verifyAccessToken: createSessionVerifier({ secret: SECRET }), db: null })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    try {
      const { token } = issueSessionToken({ address: WALLET, secret: SECRET })
      const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/me`, { headers: { Authorization: `Bearer ${token}` } })
      assert.equal(res.status, 200)
      const body = await res.json()
      assert.equal(body.user.id, WALLET)
    } finally { await new Promise((r) => server.close(r)) }
  })
})
