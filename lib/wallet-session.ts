'use client'

import { useSyncExternalStore } from 'react'
import { appConfig } from '@/lib/app-config'
import { getWalletAdapter, type GnoWalletAccount } from '@/lib/wallet'

export type WalletSessionState = {
  status: 'idle' | 'connecting' | 'connected' | 'error'
  address: string | null
  chainId: string | null
  authenticated: boolean
  error: string | null
}

const STORAGE_KEY = 'deci-wallet-session'

let state: WalletSessionState = { status: 'idle', address: null, chainId: null, authenticated: false, error: null }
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

function postJson<T>(url: string, body: unknown): Promise<T> {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(async (res) => {
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error?.message || 'Sign-in failed.')
      return data as T
    })
}

async function checkSessionCookie(address: string) {
  try {
    const res = await fetch('/api/auth/session', { cache: 'no-store' })
    const data = await res.json().catch(() => null) as { address?: string | null } | null
    const sessionAddress = data?.address || null
    if (sessionAddress && sessionAddress.toLowerCase() === address.toLowerCase()) {
      if (!state.authenticated) setState({ authenticated: true })
    } else {
      if (state.authenticated) setState({ authenticated: false })
      if (sessionAddress !== null || state.authenticated) {
        // The cookie is missing, expired or belongs to another wallet — clear it.
        void fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => undefined)
      }
    }
  } catch { /* session check is best-effort */ }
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
        state = { status: 'connected', address: parsed.address, chainId: parsed.chainId || null, authenticated: false, error: null }
        restored = true
      }
    }
  } catch { /* ignore corrupt storage */ }
  if (restored) emit()
  // Revalidate against the wallet: the stored address is only a hint until
  // Adena confirms the account is still selected. A different selected account
  // signs the previous session out so its cookie cannot be reused.
  const adapter = getWalletAdapter()
  if (adapter.isAvailable()) {
    void adapter.getAccount()
      .then((account) => {
        if (state.address && account.address.toLowerCase() !== state.address.toLowerCase()) {
          void signOutWallet()
          return
        }
        if (state.address) {
          setState({ status: 'connected', chainId: account.chainId || state.chainId })
          void checkSessionCookie(state.address)
        } else {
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
    if (state.address && account.address.toLowerCase() !== state.address.toLowerCase()) {
      // A different wallet account is now selected: drop the old session.
      disconnectWalletSession()
    }
    setState({ status: 'connected', address: account.address, chainId: account.chainId, authenticated: false, error: null })
    return account
  } catch (error) {
    setState({ status: 'error', error: error instanceof Error ? error.message : 'The wallet could not be connected.' })
    throw error
  }
}

export async function signInWithWallet() {
  const adapter = getWalletAdapter()
  if (!appConfig.rpcUrl) throw new Error('The Gno RPC is not configured.')
  const account = await adapter.getAccount()
  const challenge = await postJson<{ nonce: string; secret: string; transaction: { chainId: string; realmPath: string } }>(
    '/api/auth/challenge', { address: account.address })
  const { transactionHash } = await adapter.attestLogin({
    chainId: challenge.transaction.chainId,
    rpcUrl: appConfig.rpcUrl,
    realmPath: challenge.transaction.realmPath,
    nonce: challenge.nonce,
  })
  await postJson('/api/auth/verify', { address: account.address, nonce: challenge.nonce, secret: challenge.secret, transactionHash })
  setState({ address: account.address, chainId: account.chainId, status: 'connected', authenticated: true, error: null })
}

export async function signOutWallet() {
  await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => undefined)
  disconnectWalletSession()
}

export function disconnectWalletSession() {
  // Also clear any session cookie so a later connect cannot reuse it.
  void fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => undefined)
  setState({ status: 'idle', address: null, chainId: null, authenticated: false, error: null })
}
