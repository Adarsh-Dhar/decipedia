import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createApiServer } from '../src/app.mjs'
import { createWalletIdentityVerifier, InvalidAccessTokenError, normalizeWalletAddress } from '../src/auth/wallet-identity.mjs'

const WALLET = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj'

describe('wallet identity verifier', () => {
  it('accepts bech32 g1 addresses and normalizes case', async () => {
    const verify = createWalletIdentityVerifier()
    const identity = await verify(WALLET.toUpperCase())
    assert.equal(identity.userId, WALLET)
    assert.equal(identity.walletAddress, WALLET)
    assert.equal(identity.role, 'wallet')
  })

  it('accepts 0x hex addresses', async () => {
    const verify = createWalletIdentityVerifier()
    const identity = await verify('0x' + 'a'.repeat(40))
    assert.equal(identity.walletAddress, '0x' + 'a'.repeat(40))
  })

  it('rejects non-wallet tokens', async () => {
    const verify = createWalletIdentityVerifier()
    for (const token of ['', 'not-a-wallet', 'g1short', '0x1234', 'Bearer abc', 'a'.repeat(200)]) {
      await assert.rejects(() => verify(token), InvalidAccessTokenError)
    }
  })

  it('normalizeWalletAddress enforces the address shape', () => {
    assert.equal(normalizeWalletAddress('  ' + WALLET + '  '), WALLET)
    assert.equal(normalizeWalletAddress('random-string'), null)
    assert.equal(normalizeWalletAddress(null), null)
    assert.equal(normalizeWalletAddress(42), null)
  })
})

describe('API server wallet auth', () => {
  it('requires a bearer token for private routes and accepts wallet addresses', async () => {
    const verifyAccessToken = createWalletIdentityVerifier()
    const server = createApiServer({ verifyAccessToken, allowedOrigins: [], db: null })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`
    try {
      const anon = await fetch(`${base}/v1/me`)
      assert.equal(anon.status, 401)

      const bad = await fetch(`${base}/v1/me`, { headers: { Authorization: 'Bearer not-a-wallet' } })
      assert.equal(bad.status, 401)

      // /v1/me resolves the wallet identity even without a database.
      const ok = await fetch(`${base}/v1/me`, { headers: { Authorization: `Bearer ${WALLET}` } })
      assert.equal(ok.status, 200)
      const body = await ok.json()
      assert.equal(body.user.id, WALLET)
      assert.equal(body.user.walletAddress, WALLET)
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
