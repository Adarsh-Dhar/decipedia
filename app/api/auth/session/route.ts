import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { ApiClientError, apiRequest } from '@/lib/api-client'
import { SESSION_COOKIE } from '@/lib/auth/session-cookie'

const meSchema = z.object({ user: z.object({ id: z.string() }).passthrough() })

export async function GET(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value
  if (!token) return NextResponse.json({ address: null })
  try {
    const me = await apiRequest({ path: 'me', schema: meSchema, auth: { getAccessToken: async () => token } })
    return NextResponse.json({ address: me.user.id })
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 401) {
      const response = NextResponse.json({ address: null })
      response.cookies.delete(SESSION_COOKIE)
      return response
    }
    return NextResponse.json({ address: null, unavailable: true }, { status: 503 })
  }
}
