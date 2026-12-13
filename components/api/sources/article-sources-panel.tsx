'use client'

import useSWR from 'swr'
import type { ApiArticleSources } from '@/lib/api-schemas'
import { SourceDetail } from './source-detail'

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (!response.ok) throw new Error(`Source health is unavailable (${response.status}).`)
  return response.json() as Promise<T>
}

// "Source health" reports whether each reference URL responded to a recent
// automated check. It does not verify that a source's contents are accurate
// or authoritative — labels stay deliberately neutral.
export function ArticleSourcesPanel({ slug }: { slug: string }) {
  const sources = useSWR<ApiArticleSources>(`/api/content/articles/${encodeURIComponent(slug)}/sources`, fetchJson<ApiArticleSources>)
  if (sources.isLoading) return <p className="page-loading" role="status">Checking source health…</p>
  if (sources.error || !sources.data) return null
  const items = sources.data.items
  if (!items.length) return null
  const counts = items.reduce((acc, item) => { acc[item.status] = (acc[item.status] || 0) + 1; return acc }, {} as Record<string, number>)
  return <section className="sources-panel" aria-label="References and source health">
    <h2>References and source health</h2>
    <p className="article-deck">Automated reachability checks. A reachable link does not confirm that its contents are accurate.</p>
    <p className="source-counts">
      {counts.reachable ? `${counts.reachable} reachable` : ''}
      {counts.redirected ? ` · ${counts.redirected} redirected` : ''}
      {counts.broken ? ` · ${counts.broken} broken` : ''}
      {counts.blocked ? ` · ${counts.blocked} blocked` : ''}
      {counts.pending ? ` · ${counts.pending} unchecked` : ''}
    </p>
    <div className="source-list">{items.map((source) => <SourceDetail key={source.url} source={source} />)}</div>
  </section>
}
