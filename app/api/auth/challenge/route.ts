import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { ApiClientError, apiRequest } from '@/lib/api-client'
import { assertSameOriginMutation } from '@/lib/auth/request-security'
import { authError } from '@/lib/auth/auth-error'
import { internalHeaders } from '@/lib/auth/internal-headers'
import { clientKey, rateLimit } from '@/lib/auth/rate-limit'

const responseSchema = z.object({
  nonce: z.string(), secret: z.string(), expiresAt: z.string(),
  transaction: z.object({ chainId: z.string(), realmPath: z.string(), functionName: z.literal('Login'), args: z.array(z.string()) }),
})
const bodySchema = z.object({ address: z.string().min(1).max(100) })

export async function POST(request: NextRequest) {
  try {
    assertSameOriginMutation(request)
    if (!rateLimit(`challenge:${clientKey(request)}`, { windowMs: 60_000, max: 10 })) {
      return NextResponse.json({ error: { message: 'Too many sign-in attempts. Try again in a minute.' } }, { status: 429, headers: { 'Retry-After': '60' } })
    }
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) throw new ApiClientError('address is required.', 400)
    const result = await apiRequest({ path: 'auth/challenge', schema: responseSchema, init: { method: 'POST', headers: internalHeaders(), body: JSON.stringify(body.data) } })
    return NextResponse.json(result)
  } catch (error) { return authError(error) }
}
