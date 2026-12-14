'use client'

import { useState } from 'react'
import type { ApiKey } from '@/lib/api-schemas'

async function deleteJson(url: string): Promise<void> {
  const response = await fetch(url, { method: 'DELETE', headers: { Accept: 'application/json' } })
  const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null
  if (!response.ok) throw new Error(payload?.error?.message || `The request failed (${response.status}).`)
}

export function ApiKeyRevokeDialog({ apiKey, onRevoked, onError }: {
  apiKey: ApiKey
  onRevoked: () => void
  onError: (message: string) => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)

  const revoke = async () => {
    if (pending) return
    setPending(true)
    try {
      await deleteJson(`/api/content/me/api-keys/${encodeURIComponent(apiKey.id)}`)
      onRevoked()
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The key could not be revoked.')
    } finally {
      setPending(false)
      setConfirming(false)
    }
  }

  if (!confirming) {
    return <button className="button button-outline" type="button" onClick={() => setConfirming(true)}>Revoke</button>
  }
  return <span className="api-mode-notice" role="alertdialog" aria-label={`Revoke ${apiKey.name}`}>
    Revoke <strong>{apiKey.name}</strong> (<code>{apiKey.keyPrefix}…</code>)? This cannot be undone.
    <button className="button button-dark" type="button" disabled={pending} onClick={() => void revoke()}>{pending ? 'Revoking…' : 'Confirm revoke'}</button>
    <button className="button button-quiet" type="button" disabled={pending} onClick={() => setConfirming(false)}>Cancel</button>
  </span>
}
