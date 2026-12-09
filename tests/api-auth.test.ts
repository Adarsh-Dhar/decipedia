import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { ApiClientError } from '@/lib/api-client'
import { SESSION_COOKIE } from '@/lib/auth/session-cookie'
import { walletApiAuth } from '@/lib/api-auth'

function requestWithSession(token?: string): NextRequest {
  const headers = new Headers()
  if (token) headers.set('cookie', `${SESSION_COOKIE}=${token}`)
  return new NextRequest('https://app.example/api/content/me', { headers })
}

describe('walletApiAuth', () => {
  it('returns the session cookie value as the access token', async () => {
    const auth = walletApiAuth(requestWithSession('session-token-abc'))
    await expect(auth.getAccessToken()).resolves.toBe('session-token-abc')
  })

  it('rejects requests without a session cookie', async () => {
    const auth = walletApiAuth(requestWithSession())
    await expect(auth.getAccessToken()).rejects.toMatchObject({ status: 401 })
    await expect(auth.getAccessToken()).rejects.toBeInstanceOf(ApiClientError)
  })

  it('rejects an empty session cookie', async () => {
    const auth = walletApiAuth(requestWithSession('   '))
    await expect(auth.getAccessToken()).rejects.toMatchObject({ status: 401 })
  })
})
