'use client'

import Link from 'next/link'
import type { ApiForkOrigin } from '@/lib/api-schemas'
import { dateLabel } from '../reviews/article-review-page'
import { ForkMergeProposal } from './fork-merge-proposal'

export function ForkSourceCard({ source, slug }: { source: ApiForkOrigin; slug: string }) {
  return <section className="fork-source-card api-mode-notice">
    <span className="eyebrow">FORKED ARTICLE</span>
    <h2>Forked from <Link href={`/articles/${encodeURIComponent(source.sourceSlug)}`}>{source.sourceSlug}</Link></h2>
    <p>
      This article was created as a fork of revision {source.sourceRevisionNumber ?? 'unknown'} of{' '}
      <Link href={`/articles/${encodeURIComponent(source.sourceSlug)}`}>{source.sourceSlug}</Link>.
      {source.forkedAt && <> Forked {dateLabel(source.forkedAt)}.</>}
      {source.forkedBy && <> by @{source.forkedBy.username}.</>}
    </p>
    <p className="fork-source-hash">Source content hash <code>{source.sourceContentHash.slice(0, 16)}…</code></p>
    <p><Link className="button button-outline" href={`/articles/${encodeURIComponent(source.sourceSlug)}/forks`}>View forks of the original</Link></p>
    <ForkMergeProposal sourceSlug={source.sourceSlug} forkSlug={slug} />
  </section>
}
