import { afterEach, describe, expect, it, vi } from 'vitest'

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient }))

import { ApiClientError } from '@/lib/api-client'
import { supabaseApiAuth } from '@/lib/api-auth'

function supabaseMock({ user = { id: 'user-1' }, userError = null, session = { access_token: 'token-1', user: { id: 'user-1' }, expires_at: Math.floor(Date.now() / 1000) + 300 }, sessionError = null }: {
  user?: { id: string } | null
  userError?: Error | null
  session?: { access_token: string; user: { id: string }; expires_at?: number } | null
  sessionError?: Error | null
} = {}) {
  createClient.mockResolvedValue({ auth: {
    getUser: vi.fn().mockResolvedValue({ data: { user }, error: userError }),
    getSession: vi.fn().mockResolvedValue({ data: { session }, error: sessionError }),
  } })
}

afterEach(() => { vi.clearAllMocks() })

describe('supabaseApiAuth', () => {
  it('returns the access token for a valid authenticated session', async () => {
    supabaseMock()
    await expect(supabaseApiAuth.getAccessToken()).resolves.toBe('token-1')
  })

  it('rejects an anonymous user locally', async () => {
    supabaseMock({ user: null })
    await expect(supabaseApiAuth.getAccessToken()).rejects.toMatchObject({ status: 401 })
  })

  it('rejects getUser errors locally', async () => {
    supabaseMock({ userError: new Error('session lookup failed') })
    await expect(supabaseApiAuth.getAccessToken()).rejects.toMatchObject({ status: 401 })
  })

  it('rejects missing or expired access tokens', async () => {
    supabaseMock({ session: null })
    await expect(supabaseApiAuth.getAccessToken()).rejects.toMatchObject({ status: 401 })
    supabaseMock({ session: { access_token: 'expired', user: { id: 'user-1' }, expires_at: 1 } })
    await expect(supabaseApiAuth.getAccessToken()).rejects.toMatchObject({ status: 401 })
  })

  it('rejects a session belonging to a different user', async () => {
    supabaseMock({ session: { access_token: 'other-token', user: { id: 'user-2' } } })
    await expect(supabaseApiAuth.getAccessToken()).rejects.toMatchObject({ status: 401 })
  })

  it('preserves ApiClientError when authentication dependencies fail', async () => {
    createClient.mockRejectedValue(new ApiClientError('Authentication is required.', 401))
    await expect(supabaseApiAuth.getAccessToken()).rejects.toMatchObject({ status: 401 })
  })
})
