'use client'

import { Suspense } from 'react'
import useSWR from 'swr'
import type { ApiArticleRelation } from '@/lib/api-schemas'
import { GraphControls } from './graph-controls'
import { KnowledgeGraph } from './knowledge-graph'
import { RelationshipForm } from './relationship-form'
import { fetchJson } from '../reviews/review-inbox'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'

type RelationsResponse = { items: ApiArticleRelation[] }

export function KnowledgeGraphPage() {
  return <Suspense fallback={<p className="page-loading" role="status">Loading…</p>}>
    <KnowledgeGraphView />
  </Suspense>
}

function KnowledgeGraphView() {
  return <article className="article-reader">
    <div className="breadcrumbs"><a href="/explore">Explore</a><span>/</span><span>Knowledge graph</span></div>
    <span className="article-topic-pill">Knowledge graph</span>
    <h1>Knowledge graph</h1>
    <p className="article-deck">Accepted relationships connect published articles into a browsable network. Proposals are reviewed by article authors before they become graph edges.</p>
    <GraphControls />
    <KnowledgeGraph />
  </article>
}

// Relations panel embedded on the article page: accepted edges plus the
// propose/decide workflow for signed-in contributors.
export function ArticleRelationsPanel({ slug }: { slug: string }) {
  const relations = useSWR<RelationsResponse>(`/api/content/articles/${encodeURIComponent(slug)}/relations`, fetchJson<RelationsResponse>)
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  // Signed-in authors also see proposals they are allowed to decide.
  const ownerRelations = useSWR<RelationsResponse>(
    currentUser.data ? `/api/content/me/articles/${encodeURIComponent(slug)}/relations` : null,
    fetchJson<RelationsResponse>,
  )
  if (relations.isLoading) return <p className="page-loading" role="status">Loading relationships…</p>
  if (relations.error) return null
  const byId = new Map<string, ApiArticleRelation>()
  for (const relation of relations.data?.items || []) byId.set(relation.id, relation)
  for (const relation of ownerRelations.data?.items || []) byId.set(relation.id, relation)
  const items = [...byId.values()]
  const accepted = items.filter((relation) => relation.status === 'accepted')
  return <section className="sources-panel" aria-label="Related articles">
    <h2>Related articles</h2>
    {accepted.length === 0
      ? <p className="article-deck">No accepted relationships yet.</p>
      : <ul className="relation-list">{accepted.map((relation) => {
          const outgoing = relation.sourceSlug === slug
          const other = outgoing ? relation.targetSlug : relation.sourceSlug
          const label = relation.relationType.replaceAll('_', ' ')
          return <li key={relation.id} className="relation-item">
            <a href={`/articles/${other}`}>{other}</a>
            <span className="review-request-meta">{outgoing ? `${label} (outgoing)` : `${label} (incoming)`}</span>
          </li>
        })}</ul>}
    <RelationshipForm slug={slug} relations={items.filter((relation) => relation.status === 'proposed')} onChanged={() => { void relations.mutate(); void ownerRelations.mutate() }} />
  </section>
}
