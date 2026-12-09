import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { describe, it } from 'node:test'
import { createAuthService } from '../src/services/auth-service.mjs'
import { InvalidAccessTokenError } from '../src/auth/wallet-identity.mjs'
import { createSessionVerifier, issueSessionToken } from '../src/auth/session-token.mjs'

const WALLET = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj'
const OTHER_WALLET = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5'
const REALM = 'gno.land/r/dev/articles'
const CHAIN = 'dev'
const SESSION_SECRET = 'x'.repeat(48)
const INTERNAL_KEY = 'k'.repeat(40)
const sha256hex = (value) => createHash('sha256').update(value).digest('hex')

function decodeClaims(token) {
  return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'))
}

// In-memory stand-in for the content.auth_challenges and
// content.auth_sessions tables. query() routes on the SQL text the same way
// the service issues it.
function fakeDb() {
  const rows = []
  const sessions = []
  return {
    rows,
    sessions,
    async query(text, values = []) {
      if (text.startsWith('delete from content.auth_challenges')) {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000
        for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].expiresAt.getTime() < cutoff) rows.splice(i, 1)
        return { rows: [] }
      }
      if (text.startsWith('delete from content.auth_sessions')) {
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
        for (let i = sessions.length - 1; i >= 0; i -= 1) {
          if (new Date(sessions[i].expiresAt).getTime() < cutoff) sessions.splice(i, 1)
        }
        return { rows: [] }
      }
      if (text.startsWith('insert into content.auth_challenges')) {
        const [nonce, address, secretHash, chainId, realmPath, expiresAt] = values
        rows.push({ nonce, address, secretHash, chainId, realmPath, expiresAt, consumedAt: null, createdAt: new Date() })
        return { rows: [] }
      }
      if (text.startsWith('select nonce, address, secret_hash')) {
        const [nonce, address] = values
        const row = rows.find((item) => item.nonce === nonce && item.address === address
          && item.consumedAt === null && item.expiresAt.getTime() > Date.now())
        return { rows: row ? [{ nonce: row.nonce, address: row.address, secretHash: row.secretHash }] : [] }
      }
      if (text.startsWith('update content.auth_challenges')) {
        const [nonce] = values
        const row = rows.find((item) => item.nonce === nonce && item.consumedAt === null)
        if (!row) return { rows: [] }
        row.consumedAt = new Date()
        return { rows: [{ nonce: row.nonce }] }
      }
      if (text.startsWith('insert into content.auth_sessions')) {
        const [id, address, expiresAt] = values
        sessions.push({ id, address, expiresAt, revokedAt: null })
        return { rows: [] }
      }
      if (text.startsWith('select 1 from content.auth_sessions')) {
        const [id, address] = values
        const row = sessions.find((item) => item.id === id && item.address === address
          && item.revokedAt === null && new Date(item.expiresAt).getTime() > Date.now())
        return { rows: row ? [{ '?column?': 1 }] : [] }
      }
      if (text.startsWith('update content.auth_sessions')) {
        const [id] = values
        const row = sessions.find((item) => item.id === id && item.revokedAt === null)
        if (!row) return { rows: [] }
        row.revokedAt = new Date()
        return { rows: [{ id: row.id }] }
      }
      throw new Error(`unexpected query: ${text}`)
    },
  }
}

function fakeRpc(txs) {
  return { getTransaction: async (hash) => txs.get(hash) ?? null }
}

function loginTx({ caller = WALLET, nonce, realmPath = REALM, code = 0 } = {}) {
  return {
    chain_id: CHAIN,
    msgs: [{
      typeUrl: '/vm.m_call',
      value: { caller, send: '', pkg_path: realmPath, func: 'Login', args: [nonce] },
    }],
    tx_result: { code },
  }
}

function makeService({ db = fakeDb(), txs = new Map() } = {}) {
  return {
    db,
    service: createAuthService(db, {
      rpc: fakeRpc(txs),
      realmPath: REALM,
      chainId: CHAIN,
      sessionSecret: SESSION_SECRET,
      internalKey: INTERNAL_KEY,
      sleep: async () => {},
    }),
  }
}

async function completeLogin(service, txs, address = WALLET) {
  const challenge = await service.createChallenge({ address })
  const hash = `tx-${challenge.nonce}`
  txs.set(hash, loginTx({ nonce: challenge.nonce }))
  const result = await service.verify({ address, nonce: challenge.nonce, secret: challenge.secret, transactionHash: hash })
  return { challenge, result }
}

describe('auth service', () => {
  it('completes a valid login and returns a session token', async () => {
    const txs = new Map()
    const { db, service } = makeService({ txs })
    const { challenge, result } = await completeLogin(service, txs)
    assert.equal(result.address, WALLET)
    assert.ok(result.token.includes('.'))
    const claims = decodeClaims(result.token)
    assert.equal(claims.sid, db.sessions[0].id)
    const identity = await createSessionVerifier({ secret: SESSION_SECRET })(result.token)
    assert.equal(identity.userId, WALLET)
    assert.equal(identity.sessionId, claims.sid)
    assert.equal(challenge.transaction.functionName, 'Login')
    assert.deepEqual(challenge.transaction.args, [challenge.nonce])
  })

  it('rejects a transaction signed by a different wallet', async () => {
    const txs = new Map()
    const { service } = makeService({ txs })
    const challenge = await service.createChallenge({ address: WALLET })
    txs.set('tx-signer', loginTx({ caller: OTHER_WALLET, nonce: challenge.nonce }))
    await assert.rejects(
      () => service.verify({ address: WALLET, nonce: challenge.nonce, secret: challenge.secret, transactionHash: 'tx-signer' }),
      (error) => error.status === 401 && /SIGNER_MISMATCH/.test(error.message),
    )
  })

  it('rejects a transaction carrying a different nonce', async () => {
    const txs = new Map()
    const { service } = makeService({ txs })
    const challenge = await service.createChallenge({ address: WALLET })
    txs.set('tx-nonce', loginTx({ nonce: 'a-totally-different-nonce-16' }))
    await assert.rejects(
      () => service.verify({ address: WALLET, nonce: challenge.nonce, secret: challenge.secret, transactionHash: 'tx-nonce' }),
      (error) => error.status === 401 && /NONCE_MISMATCH/.test(error.message),
    )
  })

  it('rejects a wrong secret', async () => {
    const txs = new Map()
    const { service } = makeService({ txs })
    const challenge = await service.createChallenge({ address: WALLET })
    txs.set('tx-secret', loginTx({ nonce: challenge.nonce }))
    await assert.rejects(
      () => service.verify({ address: WALLET, nonce: challenge.nonce, secret: 'wrong-secret', transactionHash: 'tx-secret' }),
      (error) => error.status === 401,
    )
  })

  it('rejects an expired challenge', async () => {
    const { db, service } = makeService()
    const secret = randomBytes(32).toString('base64url')
    const nonce = randomBytes(24).toString('base64url')
    db.rows.push({
      nonce, address: WALLET, secretHash: sha256hex(secret), chainId: CHAIN, realmPath: REALM,
      expiresAt: new Date(Date.now() - 1000), consumedAt: null, createdAt: new Date(),
    })
    await assert.rejects(
      () => service.verify({ address: WALLET, nonce, secret, transactionHash: 'tx-any' }),
      (error) => error.status === 401,
    )
  })

  it('rejects a second use of the same challenge', async () => {
    const txs = new Map()
    const { service } = makeService({ txs })
    const challenge = await service.createChallenge({ address: WALLET })
    const hash = 'tx-replay'
    txs.set(hash, loginTx({ nonce: challenge.nonce }))
    const payload = { address: WALLET, nonce: challenge.nonce, secret: challenge.secret, transactionHash: hash }
    await service.verify(payload)
    await assert.rejects(() => service.verify(payload), (error) => error.status === 401)
  })

  it('rejects a Login call on a different realm', async () => {
    const txs = new Map()
    const { service } = makeService({ txs })
    const challenge = await service.createChallenge({ address: WALLET })
    txs.set('tx-realm', loginTx({ nonce: challenge.nonce, realmPath: 'gno.land/r/other/articles' }))
    await assert.rejects(
      () => service.verify({ address: WALLET, nonce: challenge.nonce, secret: challenge.secret, transactionHash: 'tx-realm' }),
      (error) => error.status === 401 && /WRONG_TRANSACTION/.test(error.message),
    )
  })

  it('rejects a failed transaction', async () => {
    const txs = new Map()
    const { service } = makeService({ txs })
    const challenge = await service.createChallenge({ address: WALLET })
    txs.set('tx-failed', loginTx({ nonce: challenge.nonce, code: 1 }))
    await assert.rejects(
      () => service.verify({ address: WALLET, nonce: challenge.nonce, secret: challenge.secret, transactionHash: 'tx-failed' }),
      (error) => error.status === 401 && /TRANSACTION_NOT_CONFIRMED/.test(error.message),
    )
  })

  it('never locks an address out of creating challenges', async () => {
    const { service } = makeService()
    for (let i = 0; i < 50; i += 1) await service.createChallenge({ address: WALLET })
    await service.createChallenge({ address: WALLET })
  })

  it('purges expired sessions when creating a challenge', async () => {
    const { db, service } = makeService()
    db.sessions.push({ id: 'expired-session', address: WALLET, expiresAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(), revokedAt: null })
    await service.createChallenge({ address: WALLET })
    assert.equal(db.sessions.length, 0)
  })

  it('rejects invalid addresses and missing fields', async () => {
    const { service } = makeService()
    await assert.rejects(() => service.createChallenge({ address: 'not-a-wallet' }), (error) => error.status === 400)
    await assert.rejects(
      () => service.verify({ address: WALLET, nonce: 'x', secret: 'y', transactionHash: '' }),
      (error) => error.status === 400,
    )
  })

  it('revokes a session so its token is rejected', async () => {
    const txs = new Map()
    const { db, service } = makeService({ txs })
    const { result } = await completeLogin(service, txs)
    const claims = decodeClaims(result.token)
    const isSessionActive = async (id, address) => db.sessions.some((session) => session.id === id
      && session.address === address && session.revokedAt === null
      && new Date(session.expiresAt).getTime() > Date.now())
    const verify = createSessionVerifier({ secret: SESSION_SECRET, isSessionActive })
    await verify(result.token)
    await service.revokeSession(claims.sid)
    await assert.rejects(() => verify(result.token), InvalidAccessTokenError)
  })

  it('rejects a token without a session id when session checks are enabled', async () => {
    const { token } = issueSessionToken({ address: WALLET, secret: SESSION_SECRET })
    const verify = createSessionVerifier({ secret: SESSION_SECRET, isSessionActive: async () => true })
    await assert.rejects(() => verify(token), InvalidAccessTokenError)
  })

  it('only accepts the configured internal key', () => {
    const { service } = makeService()
    assert.equal(service.isInternalCaller(INTERNAL_KEY), true)
    assert.equal(service.isInternalCaller('wrong-key'), false)
    assert.equal(service.isInternalCaller(undefined), false)
  })
})
