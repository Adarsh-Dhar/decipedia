'use client'

import { useState } from 'react'
import type { ApiKeyCreateResponse } from '@/lib/api-schemas'
import { apiKeyCreateResponseSchema } from '@/lib/api-schemas'

const SCOPES = [
  { value: 'read:articles', label: 'Read articles' },
  { value: 'read:topics', label: 'Read topics' },
  { value: 'read:search', label: 'Search' },
  { value: 'read:provenance', label: 'Read provenance' },
  { value: 'export:content', label: 'Export content' },
] as const

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null
  if (!response.ok) throw new Error(payload?.error?.message || `The request failed (${response.status}).`)
  return payload as T
}

export function ApiKeyCreateForm({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<string[]>(['read:articles'])
  const [rateLimit, setRateLimit] = useState('120')
  const [expiresAt, setExpiresAt] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<ApiKeyCreateResponse | null>(null)

  const toggleScope = (scope: string) => {
    setScopes((current) => current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope])
  }

  const submit = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const result = await postJson<ApiKeyCreateResponse>('/api/content/me/api-keys', {
        name: name.trim(),
        scopes,
        rateLimitPerMinute: Number(rateLimit) || undefined,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : undefined,
      })
      setCreated(apiKeyCreateResponseSchema.parse(result))
      setOpen(false)
      onCreated()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'The API key could not be created.')
    } finally {
      setPending(false)
    }
  }

  if (created) {
    return <section className="api-mode-notice" role="status">
      <span className="eyebrow">API KEY CREATED</span>
      <p>Copy this key now — it is shown exactly once and cannot be retrieved again.</p>
      <p><code className="api-key-secret">{created.key}</code></p>
      <button className="button button-quiet" type="button" onClick={() => { setCreated(null); setName('') }}>Done</button>
    </section>
  }

  if (!open) {
    return <button className="button button-dark" type="button" onClick={() => setOpen(true)}>Create API key</button>
  }

  return <section className="api-mode-notice">
    <label className="review-summary-field"><span>Key name</span>
      <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="e.g. Docs sync bot" />
    </label>
    <fieldset className="api-key-scopes">
      <legend>Scopes</legend>
      {SCOPES.map((scope) => <label key={scope.value}>
        <input type="checkbox" checked={scopes.includes(scope.value)} onChange={() => toggleScope(scope.value)} /> {scope.label}
        <code>{scope.value}</code>
      </label>)}
    </fieldset>
    <label className="review-summary-field"><span>Rate limit (requests/minute, 1–6000)</span>
      <input type="number" min={1} max={6000} value={rateLimit} onChange={(event) => setRateLimit(event.target.value)} />
    </label>
    <label className="review-summary-field"><span>Expiry (optional)</span>
      <input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
    </label>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <div className="proposal-actions">
      <button className="button button-dark" type="button" disabled={pending || !name.trim() || !scopes.length} onClick={() => void submit()}>{pending ? 'Creating…' : 'Create key'}</button>
      <button className="button button-quiet" type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
    </div>
  </section>
}
