import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { describe, it } from 'node:test'
import { createApiServer } from '../src/app.mjs'
import { InvalidAccessTokenError } from '../src/auth/wallet-identity.mjs'
import { createSessionVerifier, issueSessionToken } from '../src/auth/session-token.mjs'

const SECRET = 'x'.repeat(48)
const WALLET = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj'

describe('session tokens', () => {
  it('round-trips a valid token', async () => {
    const sessionId = randomUUID()
    const { token } = issueSessionToken({ address: WALLET, sessionId, secret: SECRET })
    const id = await createSessionVerifier({ secret: SECRET })(token)
    assert.equal(id.userId, WALLET)
    assert.equal(id.walletAddress, WALLET)
    assert.equal(id.role, 'wallet')
    assert.equal(id.sessionId, sessionId)
  })

  it('rejects a bare address, tampering, wrong secret and expiry', async () => {
    const verify = createSessionVerifier({ secret: SECRET })
    await assert.rejects(() => verify(WALLET), InvalidAccessTokenError)
    const { token } = issueSessionToken({ address: WALLET, sessionId: randomUUID(), secret: SECRET })
    const [body, sig] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ sub: 'g1' + 'q'.repeat(38), aud: 'decipedia-api', exp: 9999999999 })).toString('base64url')
    await assert.rejects(() => verify(`${forged}.${sig}`), InvalidAccessTokenError)
    await assert.rejects(() => verify(`${body}.${sig.slice(0, -2)}xx`), InvalidAccessTokenError)
    await assert.rejects(() => createSessionVerifier({ secret: 'y'.repeat(48) })(token), InvalidAccessTokenError)
    const old = issueSessionToken({ address: WALLET, sessionId: randomUUID(), secret: SECRET, now: 0, ttlSeconds: 10 }).token
    await assert.rejects(() => verify(old), InvalidAccessTokenError)
  })

  it('checks the server-side session when configured', async () => {
    const sessionId = randomUUID()
    const { token } = issueSessionToken({ address: WALLET, sessionId, secret: SECRET })
    const calls = []
    const verify = createSessionVerifier({
      secret: SECRET,
      isSessionActive: async (id, address) => {
        calls.push([id, address])
        return id === sessionId && address === WALLET
      },
    })
    const identity = await verify(token)
    assert.equal(identity.sessionId, sessionId)
    assert.deepEqual(calls, [[sessionId, WALLET]])

    const inactive = createSessionVerifier({ secret: SECRET, isSessionActive: async () => false })
    await assert.rejects(() => inactive(token), InvalidAccessTokenError)

    const legacy = issueSessionToken({ address: WALLET, secret: SECRET }).token
    await assert.rejects(() => verify(legacy), InvalidAccessTokenError)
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
      const { token } = issueSessionToken({ address: WALLET, sessionId: randomUUID(), secret: SECRET })
      const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/me`, { headers: { Authorization: `Bearer ${token}` } })
      assert.equal(res.status, 200)
      const body = await res.json()
      assert.equal(body.user.id, WALLET)
    } finally { await new Promise((r) => server.close(r)) }
  })

  it('requires the internal key for auth endpoints', async () => {
    const db = { query: async () => { throw new Error('unexpected query') } }
    const server = createApiServer({
      verifyAccessToken: async () => ({ userId: WALLET, walletAddress: WALLET, role: 'wallet', sessionId: null }),
      db,
      auth: {
        sessionSecret: SECRET,
        internalKey: 'k'.repeat(40),
        chainId: 'dev',
        realmPath: 'gno.land/r/dev/articles',
        rpc: {},
      },
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    try {
      const base = `http://127.0.0.1:${server.address().port}`
      const denied = await fetch(`${base}/v1/auth/challenge`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      })
      assert.equal(denied.status, 403)
      const allowed = await fetch(`${base}/v1/auth/challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-internal-key': 'k'.repeat(40) },
        body: '{}',
      })
      assert.equal(allowed.status, 400)
    } finally { await new Promise((r) => server.close(r)) }
  })

  it('revokes the session on logout and rejects the token afterwards', async () => {
    const sessionId = randomUUID()
    const sessions = [{ id: sessionId, address: WALLET, expiresAt: new Date(Date.now() + 60_000).toISOString(), revokedAt: null }]
    const db = {
      async query(text, values = []) {
        if (text.startsWith('update content.auth_sessions')) {
          const [id] = values
          const row = sessions.find((item) => item.id === id && item.revokedAt === null)
          if (row) row.revokedAt = new Date()
          return { rows: row ? [{ id: row.id }] : [] }
        }
        throw new Error(`unexpected query: ${text}`)
      },
    }
    const isSessionActive = async (id, address) => sessions.some((session) => session.id === id
      && session.address === address && session.revokedAt === null
      && new Date(session.expiresAt).getTime() > Date.now())
    const server = createApiServer({
      verifyAccessToken: createSessionVerifier({ secret: SECRET, isSessionActive }),
      db,
      auth: {
        sessionSecret: SECRET,
        internalKey: 'k'.repeat(40),
        chainId: 'dev',
        realmPath: 'gno.land/r/dev/articles',
        rpc: {},
      },
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    try {
      const { token } = issueSessionToken({ address: WALLET, sessionId, secret: SECRET })
      const base = `http://127.0.0.1:${server.address().port}`
      const logout = await fetch(`${base}/v1/me/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      assert.equal(logout.status, 200)
      assert.deepEqual(await logout.json(), { ok: true })
      assert.ok(sessions[0].revokedAt)
      const replay = await fetch(`${base}/v1/me/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      assert.equal(replay.status, 401)
    } finally { await new Promise((r) => server.close(r)) }
  })
})
