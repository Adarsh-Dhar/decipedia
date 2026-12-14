'use client'

import { useState } from 'react'
import useSWR from 'swr'
import type { ApiCollaborationSnapshot } from '@/lib/api-schemas'
import { fetchJson } from '../reviews/review-inbox'
import { dateLabel } from '../reviews/article-review-page'
import { SnapshotDiff } from './snapshot-diff'

export function CollaborationHistory({ workspaceId }: { workspaceId: string }) {
  const [open, setOpen] = useState(false)
  const [fromVersion, setFromVersion] = useState<number | null>(null)
  const [toVersion, setToVersion] = useState<number | null>(null)
  const snapshots = useSWR<{ items: ApiCollaborationSnapshot[] }>(open ? `/api/content/me/collaborations/${encodeURIComponent(workspaceId)}/snapshots` : null, fetchJson<{ items: ApiCollaborationSnapshot[] }>)
  const canCompare = fromVersion !== null && toVersion !== null && fromVersion !== toVersion
  const comparison = useSWR<{ before: ApiCollaborationSnapshot; after: ApiCollaborationSnapshot }>(
    open && canCompare ? `/api/content/me/collaborations/${encodeURIComponent(workspaceId)}/snapshots?from=${fromVersion}&to=${toVersion}` : null,
    fetchJson<{ before: ApiCollaborationSnapshot; after: ApiCollaborationSnapshot }>,
  )

  const items = snapshots.data?.items || []
  const versions = items.map((item) => item.version).sort((a, b) => a - b)

  return <section className="dashboard-card">
    <div className="section-heading">
      <div>
        <span className="eyebrow">EDIT HISTORY</span>
        <h3>Every save is a snapshot</h3>
        <p>Compare any two versions to see exactly what changed.</p>
      </div>
      <button className="button button-outline" onClick={() => setOpen((value) => !value)}>{open ? 'Hide history' : 'Show history'}</button>
    </div>
    {open && <>
      {snapshots.isLoading && <p className="page-loading" role="status">Loading snapshots…</p>}
      {snapshots.error && <p className="api-mode-notice" role="alert">{snapshots.error.message}</p>}
      {items.length > 0 && <>
        <div className="explore-controls">
          <label className="select-wrap field-grow"><span className="sr-only">Older version</span><select value={fromVersion ?? ''} onChange={(event) => setFromVersion(event.target.value ? Number(event.target.value) : null)}><option value="">Older version…</option>{versions.map((version) => <option key={version} value={version}>Version {version}</option>)}</select></label>
          <label className="select-wrap field-grow"><span className="sr-only">Newer version</span><select value={toVersion ?? ''} onChange={(event) => setToVersion(event.target.value ? Number(event.target.value) : null)}><option value="">Newer version…</option>{versions.map((version) => <option key={version} value={version}>Version {version}</option>)}</select></label>
        </div>
        {canCompare && comparison.data && <SnapshotDiff before={comparison.data.before} after={comparison.data.after} />}
        {comparison.error && <p className="api-mode-notice" role="alert">{comparison.error.message}</p>}
        <ul className="proposal-review-list">
          {items.map((item) => <li key={item.id}>
            <div className="proposal-review-head">
              <b>Version {item.version}</b>
              <span>{item.editor ? `@${item.editor.username}` : 'Contributor'}</span>
              {item.createdAt && <time>{dateLabel(item.createdAt)}</time>}
            </div>
            {item.summary && <p>{item.summary}</p>}
          </li>)}
        </ul>
      </>}
      {!snapshots.isLoading && !snapshots.error && !items.length && <p className="review-empty">No snapshots recorded yet.</p>}
    </>}
  </section>
}
