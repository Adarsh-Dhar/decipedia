import 'server-only'

import type { NextRequest } from 'next/server'
import { ApiClientError } from '@/lib/api-client'

export function assertSameOriginMutation(request: NextRequest) {
  const configuredOrigin = process.env.APP_ORIGIN
  if (!configuredOrigin) throw new ApiClientError('APP_ORIGIN is not configured.', 503)

  const origin = request.headers.get('origin')
  if (!origin) throw new ApiClientError('Origin header is required.', 403)

  let actualOrigin: string
  let expectedOrigin: string
  try {
    actualOrigin = new URL(origin).origin
    expectedOrigin = new URL(configuredOrigin).origin
  } catch {
    throw new ApiClientError('Invalid request origin.', 403)
  }

  if (actualOrigin !== expectedOrigin) throw new ApiClientError('Cross-origin requests are not allowed.', 403)

  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin') throw new ApiClientError('Cross-site requests are not allowed.', 403)

  const contentType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new ApiClientError('Content-Type must be application/json.', 415)
}
