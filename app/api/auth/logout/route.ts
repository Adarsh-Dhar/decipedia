import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { apiRequest } from '@/lib/api-client'
import { assertSameOriginMutation } from '@/lib/auth/request-security'
import { authError } from '@/lib/auth/auth-error'
import { SESSION_COOKIE } from '@/lib/auth/session-cookie'

export async function POST(request: NextRequest) {
  try {
    assertSameOriginMutation(request)
    const token = request.cookies.get(SESSION_COOKIE)?.value
    if (token) {
      try {
        await apiRequest({ path: 'me/logout', schema: z.object({ ok: z.boolean() }), init: { method: 'POST' }, auth: { getAccessToken: async () => token } })
      } catch { /* token already invalid or backend unreachable: still clear the cookie */ }
    }
    const response = NextResponse.json({ ok: true })
    response.cookies.delete(SESSION_COOKIE)
    return response
  } catch (error) { return authError(error) }
}
