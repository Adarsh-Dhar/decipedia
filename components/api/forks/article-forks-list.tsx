'use client'

import Link from 'next/link'
import type { ApiArticleForks } from '@/lib/api-schemas'
import { dateLabel } from '../reviews/article-review-page'

export function ArticleForksList({ data }: { data: ApiArticleForks }) {
  if (!data.items.length) return <p className="review-empty">No forks of this article yet.</p>
  return <ul className="proposal-review-list article-forks-list">
    {data.items.map((item) => <li key={item.article.slug}>
      <div className="proposal-review-head">
        <Link href={`/articles/${encodeURIComponent(item.article.slug)}`}><strong>{item.article.title}</strong></Link>
        <span>{item.article.author}</span>
        {item.forkedAt && <time>{dateLabel(item.forkedAt)}</time>}
      </div>
      {item.article.summary && <p>{item.article.summary}</p>}
      {item.forkedBy && <p className="proposal-meta">Forked by @{item.forkedBy.username}</p>}
    </li>)}
  </ul>
}
