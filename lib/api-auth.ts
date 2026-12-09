import 'server-only'
import type { NextRequest } from 'next/server'
import { ApiClientError, type AuthSessionProvider } from '@/lib/api-client'
import { SESSION_COOKIE } from '@/lib/auth/session-cookie'

// Wallet sign-in issues an HMAC session token stored in an httpOnly cookie.
// Same-origin /api/content/* calls carry it automatically; the route forwards
// it to the backend as the bearer token.
export function walletApiAuth(request: NextRequest): AuthSessionProvider {
  return {
    async getAccessToken() {
      const token = request.cookies.get(SESSION_COOKIE)?.value
      if (!token) throw new ApiClientError('Sign in with your wallet to access account data.', 401)
      return token
    },
  }
}
