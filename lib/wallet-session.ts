'use client'

import { useSyncExternalStore } from 'react'
import { getWalletAdapter, type GnoWalletAccount } from '@/lib/wallet'

export type WalletSessionState = {
  status: 'idle' | 'connecting' | 'connected' | 'error'
  address: string | null
  chainId: string | null
  error: string | null
}

const STORAGE_KEY = 'deci-wallet-session'

let state: WalletSessionState = { status: 'idle', address: null, chainId: null, error: null }
const listeners = new Set<() => void>()
let hydrated = false

function emit() {
  for (const listener of listeners) listener()
}

function setState(next: Partial<WalletSessionState>) {
  state = { ...state, ...next }
  try {
    if (state.address) window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ address: state.address, chainId: state.chainId }))
    else window.localStorage.removeItem(STORAGE_KEY)
  } catch { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent('deci-wallet-change', { detail: state.address ? { address: state.address, chainId: state.chainId } : null }))
  emit()
}

function hydrate() {
  if (hydrated || typeof window === 'undefined') return
  hydrated = true
  let restored = false
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const parsed = JSON.parse(stored) as { address?: string; chainId?: string | null }
      if (typeof parsed.address === 'string' && parsed.address) {
        state = { status: 'connected', address: parsed.address, chainId: parsed.chainId || null, error: null }
        restored = true
      }
    }
  } catch { /* ignore corrupt storage */ }
  if (restored) emit()
  // Revalidate against the wallet: the stored address is only a hint until
  // Adena confirms the account is still selected.
  const adapter = getWalletAdapter()
  if (adapter.isAvailable()) {
    void adapter.getAccount()
      .then((account) => {
        if (state.address && account.address.toLowerCase() === state.address.toLowerCase()) {
          setState({ status: 'connected', chainId: account.chainId || state.chainId })
        } else if (!state.address) {
          setState({ status: 'connected', address: account.address, chainId: account.chainId })
        }
      })
      .catch(() => undefined)
  }
}

export function getWalletSessionState(): WalletSessionState {
  return state
}

export function subscribeWalletSession(listener: () => void) {
  // Hydrate only after mount (subscribe runs post-commit) so the first client
  // render matches the server-rendered "not connected" state.
  hydrate()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useWalletSession(): WalletSessionState {
  return useSyncExternalStore(subscribeWalletSession, getWalletSessionState, () => state)
}

export async function connectWalletSession(): Promise<GnoWalletAccount> {
  const adapter = getWalletAdapter()
  if (!adapter.isAvailable()) throw new Error('Adena wallet is not installed.')
  setState({ status: 'connecting', error: null })
  try {
    const account = await adapter.connect()
    setState({ status: 'connected', address: account.address, chainId: account.chainId, error: null })
    return account
  } catch (error) {
    setState({ status: 'error', error: error instanceof Error ? error.message : 'The wallet could not be connected.' })
    throw error
  }
}

export function disconnectWalletSession() {
  setState({ status: 'idle', address: null, chainId: null, error: null })
}

// Headers that authenticate private /api/content/* calls as the connected
// wallet. The Next.js route forwards them to the backend as the bearer token.
export function walletAuthHeaders(): Record<string, string> {
  hydrate()
  return state.address ? { 'x-decipedia-wallet': state.address } : {}
}
