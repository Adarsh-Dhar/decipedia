'use client'

import { useSyncExternalStore } from 'react'
import { appConfig } from '@/lib/app-config'
import { getWalletSessionState, subscribeWalletSession, type WalletSessionState } from '@/lib/wallet-session'

export type WalletUser = { id: string; email: string }

export function useWalletSessionState(): WalletSessionState {
  return useSyncExternalStore(subscribeWalletSession, getWalletSessionState, () => getWalletSessionState())
}

// SWR-compatible fetcher: the "current user" is the authenticated wallet
// session. A connected-but-unsigned-in wallet is not an account.
export async function getCurrentUser(): Promise<WalletUser | null> {
  const session = getWalletSessionState()
  if (!session.address || !session.authenticated) return null
  return { id: session.address, email: '' }
}

// The "current user" is the authenticated wallet session. Returns null in
// local (demo) account mode, when no wallet is connected, or when the wallet
// has not completed sign-in.
export function useWalletUser(): WalletUser | null {
  const session = useWalletSessionState()
  if (appConfig.accountMode !== 'wallet' || !session.address || !session.authenticated) return null
  return { id: session.address, email: '' }
}
