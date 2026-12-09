import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { ApiClientError, apiRequest } from '@/lib/api-client'
import { assertSameOriginMutation } from '@/lib/auth/request-security'
import { authError } from '@/lib/auth/auth-error'
import { SESSION_COOKIE, sessionCookieOptions } from '@/lib/auth/session-cookie'

const bodySchema = z.object({
  address: z.string().min(1).max(100), nonce: z.string().min(16).max(128),
  secret: z.string().min(16).max(128), transactionHash: z.string().min(1).max(200),
})
const responseSchema = z.object({ token: z.string(), address: z.string(), expiresAt: z.string() })

export async function POST(request: NextRequest) {
  try {
    assertSameOriginMutation(request)
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) throw new ApiClientError('Invalid sign-in request.', 400)
    const result = await apiRequest({ path: 'auth/verify', schema: responseSchema, init: { method: 'POST', body: JSON.stringify(body.data) }, timeoutMs: 20_000 })
    const response = NextResponse.json({ address: result.address, expiresAt: result.expiresAt })
    response.cookies.set(SESSION_COOKIE, result.token, sessionCookieOptions)
    return response
  } catch (error) { return authError(error) }
}
