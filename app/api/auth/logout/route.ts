import { NextResponse, type NextRequest } from 'next/server'
import { assertSameOriginMutation } from '@/lib/auth/request-security'
import { authError } from '@/lib/auth/auth-error'
import { SESSION_COOKIE } from '@/lib/auth/session-cookie'

export async function POST(request: NextRequest) {
  try {
    assertSameOriginMutation(request)
    const response = NextResponse.json({ ok: true })
    response.cookies.delete(SESSION_COOKIE)
    return response
  } catch (error) { return authError(error) }
}
