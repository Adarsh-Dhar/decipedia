import 'server-only'
import { ApiClientError } from '@/lib/api-client'

export function internalHeaders(): Record<string, string> {
  const key = process.env.INTERNAL_API_KEY
  if (!key) throw new ApiClientError('Wallet sign-in is not configured.', 503)
  return { 'x-internal-key': key }
}
