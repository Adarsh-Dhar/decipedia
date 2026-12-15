'use client'

import { useEffect, useState } from 'react'
import { Download, Trash2 } from 'lucide-react'
import { getOfflineArticle, offlineStorageAvailable, removeOfflineArticle, saveOfflineArticle } from '@/lib/offline-db'

// Save/remove a published article for offline reading. Only public article
// content is stored in IndexedDB — no account or credential data.
export function SaveOfflineButton({ slug, className = '' }: { slug: string; className?: string }) {
  const [saved, setSaved] = useState(false)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const available = offlineStorageAvailable()

  useEffect(() => {
    if (!available) return
    void getOfflineArticle(slug).then((record) => setSaved(Boolean(record))).catch(() => {})
  }, [slug, available])

  if (!available) return null

  const toggle = async () => {
    if (pending) return
    setPending(true)
    setNotice('')
    try {
      if (saved) {
        await removeOfflineArticle(slug)
        setSaved(false)
        setNotice('Removed from offline library.')
      } else {
        const response = await fetch(`/api/content/articles/${encodeURIComponent(slug)}`, { cache: 'no-store' })
        if (!response.ok) throw new Error('The article could not be loaded for offline saving.')
        const body = await response.json() as { article?: Record<string, unknown> }
        const article = body.article
        if (!article?.title || !article?.content) throw new Error('The article content was incomplete.')
        await saveOfflineArticle({
          slug,
          title: String(article.title),
          summary: String(article.summary || ''),
          topic: String(article.topic || ''),
          author: String(article.author || ''),
          content: String(article.content),
          references: Array.isArray(article.references) ? article.references.map(String) : [],
          readingTime: typeof article.readingTime === 'number' ? article.readingTime : undefined,
          updatedAt: typeof article.updatedAt === 'string' ? article.updatedAt : null,
        })
        setSaved(true)
        setNotice('Saved for offline reading.')
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Offline saving failed.')
    } finally {
      setPending(false)
    }
  }

  return <span className={`save-offline-wrap ${className}`}>
    <button
      type="button"
      className="button button-outline"
      aria-pressed={saved}
      disabled={pending}
      onClick={() => void toggle()}
    >
      {saved ? <Trash2 size={14} /> : <Download size={14} />}
      {saved ? 'Remove offline copy' : 'Save offline'}
    </button>
    {notice && <span className="save-offline-notice" role="status">{notice}</span>}
  </span>
}
