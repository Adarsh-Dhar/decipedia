'use client'

import { useState } from 'react'
import useSWR from 'swr'
import type { ApiArticleSources, ApiSourceHistoryResponse } from '@/lib/api-schemas'
import { useWalletSession } from '@/lib/wallet-session'
import { SourceDetail } from './source-detail'

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (!response.ok) throw new Error(`Source health is unavailable (${response.status}).`)
  return response.json() as Promise<T>
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'Not checked yet',
  reachable: 'Reachable',
  redirected: 'Redirected',
  broken: 'Broken',
  blocked: 'Blocked',
  unauthorized: 'Requires authorization',
  forbidden: 'Forbidden',
  rate_limited: 'Rate limited',
  soft_404: 'Soft 404',
  paywall: 'Paywalled',
}

// "Source health" reports whether each reference URL responded to a recent
// automated check. It does not verify that a source's contents are accurate
// or authoritative — labels stay deliberately neutral.
export function ArticleSourcesPanel({ slug }: { slug: string }) {
  const walletSession = useWalletSession()
  const [revision, setRevision] = useState('')
  const [rechecking, setRechecking] = useState(false)
  const [recheckMessage, setRecheckMessage] = useState('')
  const sources = useSWR<ApiArticleSources>(`/api/content/articles/${encodeURIComponent(slug)}/sources${revision ? `?revision=${encodeURIComponent(revision)}` : ''}`, fetchJson<ApiArticleSources>)
  const history = useSWR<ApiSourceHistoryResponse>(`/api/content/articles/${encodeURIComponent(slug)}/sources/history`, fetchJson<ApiSourceHistoryResponse>)
  const revisions = [...new Map((history.data?.items || []).map((item) => [item.revisionId || `rev-${item.revisionNumber}`, item])).values()]
    .sort((a, b) => (b.revisionNumber || 0) - (a.revisionNumber || 0))
  if (sources.isLoading) return <p className="page-loading" role="status">Checking source health…</p>
  if (sources.error || !sources.data) return null
  const items = sources.data.items
  if (!items.length && !revisions.length) return null
  const counts = items.reduce((acc, item) => { acc[item.status] = (acc[item.status] || 0) + 1; return acc }, {} as Record<string, number>)
  const parts = [
    counts.reachable ? `${counts.reachable} reachable` : '',
    counts.redirected ? `${counts.redirected} redirected` : '',
    counts.broken ? `${counts.broken} broken` : '',
    counts.unauthorized ? `${counts.unauthorized} unauthorized` : '',
    counts.forbidden ? `${counts.forbidden} forbidden` : '',
    counts.rate_limited ? `${counts.rate_limited} rate limited` : '',
    counts.blocked ? `${counts.blocked} blocked` : '',
    counts.soft_404 ? `${counts.soft_404} soft 404` : '',
    counts.paywall ? `${counts.paywall} paywalled` : '',
    counts.pending ? `${counts.pending} unchecked` : '',
  ].filter(Boolean)

  const recheck = async () => {
    setRechecking(true); setRecheckMessage('')
    try {
      const response = await fetch(`/api/content/me/articles/${encodeURIComponent(slug)}/sources/recheck`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}' })
      const body = await response.json().catch(() => null) as { error?: { message?: string }; summary?: { healthy?: number; unhealthy?: number } } | null
      if (!response.ok) throw new Error(body?.error?.message || `Re-check failed (${response.status}).`)
      setRecheckMessage(`Re-checked ${body?.summary ? '' : ''}sources — see updated statuses below.`)
      await sources.mutate(); await history.mutate()
    } catch (error) {
      setRecheckMessage(error instanceof Error ? error.message : 'The re-check could not be completed.')
    } finally {
      setRechecking(false)
    }
  }

  return <section className="sources-panel" aria-label="References and source health">
    <h2>References and source health</h2>
    <p className="article-deck">Automated reachability checks. A reachable link does not confirm that its contents are accurate.</p>
    <p className="source-counts">{parts.join(' · ') || 'No checks recorded yet.'}</p>
    <div className="explore-controls">
      {revisions.length > 1 && <label className="select-wrap select-sort"><span className="sr-only">Checks for revision</span><select value={revision} onChange={(event) => setRevision(event.target.value)}><option value="">Latest revision</option>{revisions.map((item) => <option key={item.revisionId || item.revisionNumber} value={item.revisionId || String(item.revisionNumber)}>{item.revisionNumber ? `Revision ${item.revisionNumber}` : 'Earlier revision'} · {STATUS_LABELS[item.status] || item.status}</option>)}</select></label>}
      {walletSession.authenticated && <button className="button button-outline" disabled={rechecking} onClick={() => void recheck()}>{rechecking ? 'Checking…' : 'Re-check sources'}</button>}
      {recheckMessage && <span className="source-counts" role="status">{recheckMessage}</span>}
    </div>
    {items.length > 0 && <div className="source-list">{items.map((source) => <SourceDetail key={source.url} source={source} />)}</div>}
    {!items.length && revisions.length > 0 && <p className="article-deck">No source checks are recorded for this revision yet.</p>}
  </section>
}
