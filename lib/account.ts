'use client'

import { useSyncExternalStore } from 'react'
import { appConfig } from '@/lib/app-config'
import { getWalletSessionState, subscribeWalletSession, type WalletSessionState } from '@/lib/wallet-session'

export type WalletUser = { id: string; email: string }

export function useWalletSessionState(): WalletSessionState {
  return useSyncExternalStore(subscribeWalletSession, getWalletSessionState, () => getWalletSessionState())
}

// SWR-compatible fetcher: the "current user" is the connected wallet address.
export async function getCurrentUser(): Promise<WalletUser | null> {
  const session = getWalletSessionState()
  if (!session.address) return null
  return { id: session.address, email: '' }
}

// The "current user" is the connected wallet address. Returns null in local
// (demo) account mode or when no wallet is connected.
export function useWalletUser(): WalletUser | null {
  const session = useWalletSessionState()
  if (appConfig.accountMode !== 'wallet' || !session.address) return null
  return { id: session.address, email: '' }
}
