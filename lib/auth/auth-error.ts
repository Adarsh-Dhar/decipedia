import 'server-only'

import { NextResponse } from 'next/server'
import { ApiClientError } from '@/lib/api-client'

export function authError(error: unknown) {
  const status = error instanceof ApiClientError ? error.status : 500
  const message = error instanceof ApiClientError ? error.message : 'Sign-in failed.'
  return NextResponse.json({ error: { message } }, { status: status >= 400 && status <= 599 ? status : 500 })
}
