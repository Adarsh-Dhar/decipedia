import { describe, expect, it } from 'vitest'
import type { NextRequest } from 'next/server'
import { ApiClientError } from '@/lib/api-client'
import { WALLET_HEADER, walletApiAuth } from '@/lib/api-auth'

function requestWithWallet(address?: string): NextRequest {
  const headers = new Headers()
  if (address) headers.set(WALLET_HEADER, address)
  return { headers } as unknown as NextRequest
}

describe('walletApiAuth', () => {
  it('returns the wallet address as the access token', async () => {
    const auth = walletApiAuth(requestWithWallet('g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj'))
    await expect(auth.getAccessToken()).resolves.toBe('g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj')
  })

  it('trims surrounding whitespace', async () => {
    const auth = walletApiAuth(requestWithWallet('  g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj  '))
    await expect(auth.getAccessToken()).resolves.toBe('g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj')
  })

  it('rejects requests without a wallet header', async () => {
    const auth = walletApiAuth(requestWithWallet())
    await expect(auth.getAccessToken()).rejects.toMatchObject({ status: 401 })
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(ApiClientError)
  })

  it('rejects an empty wallet header', async () => {
    const auth = walletApiAuth(requestWithWallet('   '))
    await expect(auth.getAccessToken()).rejects.toMatchObject({ status: 401 })
  })
})
