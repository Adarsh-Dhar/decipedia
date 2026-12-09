import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { normalizeWalletAddress } from '../src/auth/wallet-identity.mjs'

const WALLET = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj'

describe('normalizeWalletAddress', () => {
  it('normalizes case and surrounding whitespace', () => {
    assert.equal(normalizeWalletAddress('  ' + WALLET.toUpperCase() + '  '), WALLET)
  })

  it('accepts 0x hex addresses', () => {
    assert.equal(normalizeWalletAddress('0x' + 'A'.repeat(40)), '0x' + 'a'.repeat(40))
  })

  it('rejects non-wallet values', () => {
    for (const value of ['', 'not-a-wallet', 'g1short', '0x1234', 'Bearer abc', 'a'.repeat(200), null, 42]) {
      assert.equal(normalizeWalletAddress(value), null)
    }
  })
})
