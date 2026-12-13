'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import useSWR from 'swr'
import { AppShell } from '../../../app-shell'

type SharedItem = {
  articleSlug: string
  collectionName: string | null
  readAt: string | null
  progress: number | null
  savedAt: string | null
  article: { slug: string; title: string; summary: string; topic: string; topicSlug: string | null; status: string; updatedAt: string | null } | null
}
type SharedCollection = { name: string; description: string; sharedAt: string | null; items: SharedItem[] }

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (!response.ok) throw new Error(response.status === 404 ? 'This shared collection does not exist or is no longer shared.' : `The collection could not be loaded (${response.status}).`)
  return response.json() as Promise<T>
}

function SharedCollectionView({ token }: { token: string }) {
  const collection = useSWR<SharedCollection>(`/api/content/shared/bookmark-collections/${encodeURIComponent(token)}`, fetchJson<SharedCollection>)
  if (collection.isLoading) return <p className="page-loading" role="status">Loading shared collection…</p>
  if (collection.error || !collection.data) return <section className="api-mode-notice" role="alert"><span className="eyebrow">SHARED LIST</span><h2>Collection unavailable</h2><p>{collection.error?.message || 'This shared collection could not be loaded.'}</p></section>
  const data = collection.data
  return <>
    <span className="eyebrow">SHARED READING LIST</span>
    <h1>{data.name}</h1>
    {data.description && <p className="article-deck">{data.description}</p>}
    <p className="source-counts">{data.items.length} {data.items.length === 1 ? 'article' : 'articles'}{data.sharedAt ? ` · shared ${new Date(data.sharedAt).toLocaleDateString()}` : ''}</p>
    {data.items.length ? <div className="recent-list">{data.items.map((item) => <article className="article-row" key={item.articleSlug}>
      <span className="row-main">
        <b>{item.article ? <Link href={`/articles/${item.articleSlug}`}>{item.article.title}</Link> : item.articleSlug}</b>
        <span>{item.article ? `${item.article.summary} · ${item.article.topic}` : 'This article is no longer available.'}</span>
        <span>{item.readAt ? 'Read' : item.progress !== null ? `${item.progress}% read` : 'Unread'}</span>
      </span>
      {item.article && <Link className="row-topic" href={`/articles/${item.articleSlug}`}>Read</Link>}
    </article>)}</div> : <div className="empty-state"><h3>This collection is empty</h3><p>The owner has not added any articles yet.</p></div>}
  </>
}

export default function SharedBookmarkCollectionPage() {
  const params = useParams<{ token: string }>()
  return <AppShell><SharedCollectionView token={params.token} /></AppShell>
}
