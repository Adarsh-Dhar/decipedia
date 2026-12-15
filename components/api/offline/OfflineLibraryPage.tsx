'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'
import { ArrowLeft, BookOpen, RefreshCw, Trash2 } from 'lucide-react'
import { getOfflineArticle, listOfflineArticles, offlineStorageAvailable, removeOfflineArticle, saveOfflineArticle, type OfflineArticle } from '@/lib/offline-db'

function dateLabel(value: string | null | undefined) {
  if (!value) return 'unknown date'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

// Dedicated offline library: lists articles saved for offline reading,
// renders them from IndexedDB, and refreshes stale copies when the network
// is reachable again.
export function OfflineLibraryPage() {
  const [articles, setArticles] = useState<OfflineArticle[] | null>(null)
  const [openSlug, setOpenSlug] = useState<string | null>(null)
  const [openArticle, setOpenArticle] = useState<OfflineArticle | null>(null)
  const [notice, setNotice] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const available = offlineStorageAvailable()

  const refresh = useCallback(async () => {
    if (!available) { setArticles([]); return }
    try {
      setArticles(await listOfflineArticles())
    } catch {
      setArticles([])
    }
  }, [available])

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  const open = async (slug: string) => {
    if (openSlug === slug) { setOpenSlug(null); setOpenArticle(null); return }
    setOpenSlug(slug)
    setOpenArticle(await getOfflineArticle(slug).catch(() => null))
  }

  const remove = async (slug: string) => {
    await removeOfflineArticle(slug).catch(() => {})
    if (openSlug === slug) { setOpenSlug(null); setOpenArticle(null) }
    await refresh()
  }

  // Refresh a saved copy from the network when connectivity returns.
  const refreshArticle = async (article: OfflineArticle) => {
    if (!navigator.onLine) { setNotice('You are offline — showing the saved copy.'); return }
    setRefreshing(true)
    setNotice('')
    try {
      const response = await fetch(`/api/content/articles/${encodeURIComponent(article.slug)}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('Refresh failed.')
      const body = await response.json() as { article?: Record<string, unknown> }
      const fresh = body.article
      if (fresh?.content) {
        await saveOfflineArticle({
          slug: article.slug,
          title: String(fresh.title || article.title),
          summary: String(fresh.summary || article.summary),
          topic: String(fresh.topic || article.topic),
          author: String(fresh.author || article.author),
          content: String(fresh.content),
          references: Array.isArray(fresh.references) ? fresh.references.map(String) : article.references,
          readingTime: typeof fresh.readingTime === 'number' ? fresh.readingTime : article.readingTime,
          updatedAt: typeof fresh.updatedAt === 'string' ? fresh.updatedAt : article.updatedAt,
        })
        setNotice('Offline copy updated.')
        await refresh()
        if (openSlug === article.slug) setOpenArticle(await getOfflineArticle(article.slug))
      }
    } catch {
      setNotice('Could not refresh — showing the saved copy.')
    } finally {
      setRefreshing(false)
    }
  }

  if (!available) {
    return <section className="page-intro"><h1>Offline library</h1><p className="page-loading">Offline storage is not available in this browser.</p></section>
  }

  return <article className="article-reader">
    <div className="breadcrumbs"><Link href="/">Home</Link><span>/</span><span>Offline library</span></div>
    <header className="page-intro">
      <p className="eyebrow">OFFLINE READING</p>
      <h1>Offline library</h1>
      <p>Articles you saved for offline reading. Copies are stored on this device only and refresh when you are back online.</p>
    </header>
    {notice && <p className="api-mode-notice" role="status">{notice}</p>}
    {articles === null ? <p className="page-loading" role="status">Loading offline library…</p>
      : articles.length === 0 ? <p className="article-deck">No articles saved yet. Use “Save offline” on any article to keep a copy here.</p>
      : <ul className="offline-list">
        {articles.map((article) => (
          <li key={article.slug} className="offline-item">
            <button type="button" className="offline-item-toggle" aria-expanded={openSlug === article.slug} onClick={() => void open(article.slug)}>
              <BookOpen size={15} />
              <span className="offline-item-main">
                <strong>{article.title}</strong>
                <span className="offline-item-meta">Saved {dateLabel(article.savedAt)} · updated {dateLabel(article.updatedAt)}</span>
              </span>
              <ArrowLeft size={14} style={{ transform: 'rotate(180deg)' }} />
            </button>
            {openSlug === article.slug && openArticle && (
              <div className="offline-item-body">
                <p className="article-deck">{openArticle.summary}</p>
                <p className="article-byline"><span>{openArticle.author}</span><span>Saved {dateLabel(openArticle.savedAt)}</span></p>
                <div className="article-body"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{openArticle.content}</ReactMarkdown></div>
                <div className="offline-item-actions">
                  <button type="button" className="button button-outline" disabled={refreshing} onClick={() => void refreshArticle(openArticle)}>
                    <RefreshCw size={14} /> {refreshing ? 'Refreshing…' : 'Refresh copy'}
                  </button>
                  <button type="button" className="button button-quiet" onClick={() => void remove(article.slug)}>
                    <Trash2 size={14} /> Remove
                  </button>
                  <Link className="button button-quiet" href={`/articles/${encodeURIComponent(article.slug)}`}>Open live page</Link>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>}
  </article>
}
