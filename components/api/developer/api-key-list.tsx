'use client'

import { useState } from 'react'
import type { ApiKey } from '@/lib/api-schemas'
import { dateLabel } from '../reviews/article-review-page'
import { ApiKeyRevokeDialog } from './api-key-revoke-dialog'

export function ApiKeyList({ items, onChanged }: { items: ApiKey[]; onChanged: () => void }) {
  const [error, setError] = useState('')

  if (!items.length) return <p className="review-empty">No API keys yet. Create one to call the developer API.</p>
  return <>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <ul className="proposal-review-list api-key-list">
      {items.map((key) => <li key={key.id}>
        <div className="proposal-review-head">
          <strong>{key.name}</strong>
          <code>{key.keyPrefix}…</code>
          <span className={`proposal-status proposal-status-${key.status}`}>{key.status}</span>
        </div>
        <p className="proposal-meta">
          Scopes: {key.scopes.join(', ')} · {key.rateLimitPerMinute} req/min
          {key.expiresAt ? ` · expires ${dateLabel(key.expiresAt)}` : ' · no expiry'}
          {key.lastUsedAt ? ` · last used ${dateLabel(key.lastUsedAt)}` : ''}
          {key.createdAt ? ` · created ${dateLabel(key.createdAt)}` : ''}
        </p>
        {key.status === 'active' && <ApiKeyRevokeDialog apiKey={key} onRevoked={onChanged} onError={setError} />}
      </li>)}
    </ul>
  </>
}
