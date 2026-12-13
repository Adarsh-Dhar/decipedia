import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { ApiClientError, apiRequest } from '@/lib/api-client'
import { assertSameOriginMutation } from '@/lib/auth/request-security'
import { authError } from '@/lib/auth/auth-error'
import { SESSION_COOKIE, sessionCookieOptionsFor } from '@/lib/auth/session-cookie'
import { internalHeaders } from '@/lib/auth/internal-headers'
import { clientKey, rateLimit } from '@/lib/auth/rate-limit'

const bodySchema = z.object({
  address: z.string().min(1).max(100), nonce: z.string().min(16).max(128),
  secret: z.string().min(16).max(128), transactionHash: z.string().min(1).max(200),
})
const responseSchema = z.object({ token: z.string(), address: z.string(), expiresAt: z.string() })

export async function POST(request: NextRequest) {
  try {
    assertSameOriginMutation(request)
    if (!rateLimit(`verify:${clientKey(request)}`, { windowMs: 60_000, max: 20 })) {
      return NextResponse.json({ error: { message: 'Too many sign-in attempts. Try again in a minute.' } }, { status: 429, headers: { 'Retry-After': '60' } })
    }
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) throw new ApiClientError('Invalid sign-in request.', 400)
    const result = await apiRequest({ path: 'auth/verify', schema: responseSchema, init: { method: 'POST', headers: internalHeaders(), body: JSON.stringify(body.data) }, timeoutMs: 20_000 })
    const response = NextResponse.json({ address: result.address, expiresAt: result.expiresAt })
    response.cookies.set(SESSION_COOKIE, result.token, sessionCookieOptionsFor(request))
    return response
  } catch (error) { return authError(error) }
}
