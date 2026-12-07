import 'server-only'
import type { NextRequest } from 'next/server'
import { ApiClientError, type AuthSessionProvider } from '@/lib/api-client'

export const WALLET_HEADER = 'x-decipedia-wallet'

// Wallet-address auth: the browser sends the connected wallet address in
// x-decipedia-wallet; the backend validates its shape and treats it as the
// account identity.
export function walletApiAuth(request: NextRequest): AuthSessionProvider {
  return {
    async getAccessToken() {
      const address = request.headers.get(WALLET_HEADER)?.trim()
      if (!address) throw new ApiClientError('Connect your wallet to access account data.', 401)
      return address
    },
  }
}
