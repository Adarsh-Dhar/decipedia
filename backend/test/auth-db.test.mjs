import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { createApiServer } from '../src/app.mjs'
import { createSessionStore } from '../src/auth/session-store.mjs'
import { createSessionVerifier } from '../src/auth/session-token.mjs'

// Integration tests against a real PostgreSQL database with all migrations
// applied. They exercise the real SQL behind wallet sign-in and sessions,
// which the in-memory fakes in auth-service.test.mjs cannot. Only
// DECIPEDIA_TEST_DATABASE_URL enables them (never DATABASE_URL), so they can
// not run against a development or production database by accident.
const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

const REALM = 'gno.land/r/test/articles'
const CHAIN = 'test-1'
const SESSION_SECRET = 's'.repeat(48)
const INTERNAL_KEY = 'k'.repeat(48)
const BECH32_BODY = '023456789acdefghjklmnpqrstuvwxyz'

function randomWallet() {
  const bytes = randomBytes(38)
  return `g1${Array.from(bytes, (byte) => BECH32_BODY[byte % BECH32_BODY.length]).join('')}`
}

let pool
let server
let baseUrl
let wallet
const txs = new Map()

async function api(path, { method = 'GET', body, token, internal = false } = {}) {
  const headers = {}
  if (body) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  if (internal) headers['x-internal-key'] = INTERNAL_KEY
  return fetch(`${baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
}

async function login() {
  const challengeRes = await api('/v1/auth/challenge', { method: 'POST', body: { address: wallet }, internal: true })
  assert.equal(challengeRes.status, 201)
  const challenge = await challengeRes.json()
  const hash = `tx-${challenge.nonce}`
  txs.set(hash, {
    chain_id: CHAIN,
    msgs: [{ typeUrl: '/vm.m_call', value: { caller: wallet, send: '', pkg_path: REALM, func: 'Login', args: [challenge.nonce] } }],
    tx_result: { code: 0 },
  })
  const verifyRes = await api('/v1/auth/verify', {
    method: 'POST',
    internal: true,
    body: { address: wallet, nonce: challenge.nonce, secret: challenge.secret, transactionHash: hash },
  })
  return { challenge, hash, verifyRes }
}

suite('wallet auth against PostgreSQL', () => {
  before(async () => {
    wallet = randomWallet()
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    const db = {
      query: (text, values) => pool.query(text, values),
      withTransaction: async (callback) => {
        const client = await pool.connect()
        try {
          await client.query('BEGIN')
          const result = await callback(client)
          await client.query('COMMIT')
          return result
        } catch (error) {
          await client.query('ROLLBACK')
          throw error
        } finally {
          client.release()
        }
      },
    }
    const sessions = createSessionStore(db)
    server = createApiServer({
      verifyAccessToken: createSessionVerifier({
        secret: SESSION_SECRET,
        isSessionActive: (id, address) => sessions.isActive(id, address),
      }),
      db,
      auth: {
        rpc: { getTransaction: async (hash) => txs.get(hash) ?? null },
        realmPath: REALM,
        chainId: CHAIN,
        sessionSecret: SESSION_SECRET,
        internalKey: INTERNAL_KEY,
        sleep: async () => {},
      },
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    await new Promise((resolve) => server.close(resolve))
    await pool.query('delete from content.auth_sessions where address = $1', [wallet])
    await pool.query('delete from content.auth_challenges where address = $1', [wallet])
    await pool.end()
  })

  it('only the backend role can touch auth and account tables', async () => {
    const tables = ['auth_challenges', 'auth_sessions', 'account_drafts', 'account_bookmarks', 'account_preferences']
    const privileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE']
    for (const role of ['anon', 'authenticated', 'decipedia_indexer']) {
      for (const table of tables) {
        for (const privilege of privileges) {
          // The indexer may READ account_preferences (SELECT only) so
          // recordChainConfirmation can honor the notify_article_updates
          // flag; it must never write auth or account data.
          if (role === 'decipedia_indexer' && table === 'account_preferences' && privilege === 'SELECT') continue
          const { rows } = await pool.query('select has_table_privilege($1, $2, $3) as allowed', [role, `content.${table}`, privilege])
          assert.equal(rows[0].allowed, false, `${role} must not have ${privilege} on content.${table}`)
        }
      }
    }
    for (const privilege of ['INSERT', 'UPDATE', 'DELETE']) {
      const { rows } = await pool.query('select has_table_privilege($1, $2, $3) as allowed', ['decipedia_indexer', 'content.account_preferences', privilege])
      assert.equal(rows[0].allowed, false, `decipedia_indexer must not have ${privilege} on content.account_preferences`)
    }
    {
      const { rows } = await pool.query('select has_table_privilege($1, $2, $3) as allowed', ['decipedia_indexer', 'content.account_preferences', 'SELECT'])
      assert.equal(rows[0].allowed, true, 'decipedia_indexer needs SELECT on content.account_preferences for notification preferences')
    }
    for (const table of ['auth_challenges', 'auth_sessions']) {
      for (const privilege of privileges) {
        const { rows } = await pool.query('select has_table_privilege($1, $2, $3) as allowed', ['decipedia_backend', `content.${table}`, privilege])
        assert.equal(rows[0].allowed, true, `decipedia_backend needs ${privilege} on content.${table}`)
      }
    }
  })

  it('rejects /v1/auth/* calls without the internal key', async () => {
    const withoutKey = await api('/v1/auth/challenge', { method: 'POST', body: { address: wallet } })
    assert.equal(withoutKey.status, 403)
    const wrongKey = await fetch(`${baseUrl}/v1/auth/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-key': 'x'.repeat(48) },
      body: JSON.stringify({ address: wallet }),
    })
    assert.equal(wrongKey.status, 403)
  })

  it('signs in, serves /v1/me, then revokes the session on logout', async () => {
    const { verifyRes } = await login()
    assert.equal(verifyRes.status, 200)
    const { token, address } = await verifyRes.json()
    assert.equal(address, wallet)

    const me = await api('/v1/me', { token })
    assert.equal(me.status, 200)
    assert.equal((await me.json()).user.id, wallet)

    const logout = await api('/v1/me/logout', { method: 'POST', token })
    assert.equal(logout.status, 200)

    const replay = await api('/v1/me', { token })
    assert.equal(replay.status, 401)
    const { rows } = await pool.query('select revoked_at from content.auth_sessions where address = $1 order by created_at desc limit 1', [wallet])
    assert.ok(rows[0].revoked_at)
  })

  it('rejects a session whose database row has expired', async () => {
    const { verifyRes } = await login()
    const { token } = await verifyRes.json()
    assert.equal((await api('/v1/me', { token })).status, 200)
    await pool.query(`update content.auth_sessions set expires_at = now() - interval '1 minute' where address = $1`, [wallet])
    assert.equal((await api('/v1/me', { token })).status, 401)
  })

  it('does not let a challenge be used twice, or after it expires', async () => {
    const first = await login()
    assert.equal(first.verifyRes.status, 200)
    const replay = await api('/v1/auth/verify', {
      method: 'POST',
      internal: true,
      body: { address: wallet, nonce: first.challenge.nonce, secret: first.challenge.secret, transactionHash: first.hash },
    })
    assert.equal(replay.status, 401)

    const challengeRes = await api('/v1/auth/challenge', { method: 'POST', body: { address: wallet }, internal: true })
    const challenge = await challengeRes.json()
    await pool.query(`update content.auth_challenges set expires_at = now() - interval '1 second' where nonce = $1`, [challenge.nonce])
    const hash = `tx-${challenge.nonce}`
    txs.set(hash, {
      chain_id: CHAIN,
      msgs: [{ typeUrl: '/vm.m_call', value: { caller: wallet, send: '', pkg_path: REALM, func: 'Login', args: [challenge.nonce] } }],
      tx_result: { code: 0 },
    })
    const expired = await api('/v1/auth/verify', {
      method: 'POST',
      internal: true,
      body: { address: wallet, nonce: challenge.nonce, secret: challenge.secret, transactionHash: hash },
    })
    assert.equal(expired.status, 401)
  })

  it('rejects a bare wallet address and a token for another wallet', async () => {
    assert.equal((await api('/v1/me', { token: wallet })).status, 401)
    const { verifyRes } = await login()
    const { token } = await verifyRes.json()
    const other = randomWallet()
    const forged = `${Buffer.from(JSON.stringify({ sub: other, sid: '11111111-1111-4111-8111-111111111111', aud: 'decipedia-api', exp: 9999999999 })).toString('base64url')}.${token.split('.')[1]}`
    assert.equal((await api('/v1/me', { token: forged })).status, 401)
  })

  it('purges long-expired sessions when a new challenge is created', async () => {
    await pool.query(
      `insert into content.auth_sessions (address, expires_at) values ($1, now() - interval '31 days')`, [wallet])
    const before = await pool.query(`select count(*)::int as n from content.auth_sessions where address = $1 and expires_at < now() - interval '30 days'`, [wallet])
    assert.equal(before.rows[0].n, 1)
    const res = await api('/v1/auth/challenge', { method: 'POST', body: { address: wallet }, internal: true })
    assert.equal(res.status, 201)
    const after = await pool.query(`select count(*)::int as n from content.auth_sessions where address = $1 and expires_at < now() - interval '30 days'`, [wallet])
    assert.equal(after.rows[0].n, 0)
  })
})
