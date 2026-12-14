'use client'

import Link from 'next/link'
import { useState } from 'react'
import useSWR from 'swr'
import { ArrowRight, BookOpen, Check } from 'lucide-react'
import { learningPathApi, type LearningPath } from '@/lib/roadmap-data'
import { connectWalletSession, signInWithWallet, useWalletSession } from '@/lib/wallet-session'

function dateLabel(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

export function LearningPathsPage() {
  const { data, error, isLoading, mutate } = useSWR('/api/content/learning-paths?limit=50', () => learningPathApi.list(), { revalidateOnFocus: false })
  const wallet = useWalletSession()
  const mine = useSWR(wallet.authenticated ? '/me/learning-paths' : null, () => learningPathApi.mine(), { revalidateOnFocus: false })
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const create = async () => {
    setBusy(true); setMessage('')
    try {
      const result = await learningPathApi.create({ title, description: description || undefined })
      setCreating(false); setTitle(''); setDescription('')
      await mine.mutate?.()
      window.location.href = `/learning-paths/${result.path.slug}`
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'The learning path could not be created.')
    } finally { setBusy(false) }
  }

  return <>
    <div className="page-heading-row"><div><span className="eyebrow">LEARNING PATHS</span><h1>Learning paths</h1><p>Ordered article sequences that guide readers from fundamentals to depth.</p></div>
      {wallet.authenticated
        ? <button className="button button-dark" onClick={() => setCreating((value) => !value)}>New path</button>
        : <button className="button button-dark" onClick={() => void connectWalletSession().then(() => signInWithWallet()).catch(() => setMessage('Connect your wallet to create a learning path.'))}>Connect wallet</button>}
    </div>
    {creating && <section className="dashboard-card">
      <h3>Create a learning path</h3>
      <div className="explore-controls">
        <input placeholder="Path title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160}/>
        <input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000}/>
        <button className="button button-dark" disabled={busy || !title.trim()} onClick={() => void create()}>{busy ? 'Creating…' : 'Create draft'}</button>
      </div>
      <p className="row-topic">Paths start as drafts. Publish from the path page when the article order is ready.</p>
    </section>}
    {message && <p className="api-mode-notice" role="alert">{message}</p>}

    {mine.data && mine.data.items.length > 0 && <section>
      <span className="eyebrow">YOUR PATHS</span>
      <h2>Drafts and published</h2>
      <div className="recent-list">{mine.data.items.map((path) => <div className="activity-row" key={path.id}>
        <Link className="row-main" href={`/learning-paths/${path.slug}`}>
          <b>{path.title}</b>
          <span>{path.itemCount ?? path.items?.length ?? 0} articles · {path.status}{path.progress ? ` · ${path.progress.completed}/${path.progress.total} completed` : ''}</span>
        </Link>
        <span className="row-topic">{path.status === 'draft' ? 'Draft' : path.status === 'archived' ? 'Archived' : 'Published'}</span>
      </div>)}</div>
    </section>}

    {isLoading && <p className="page-loading" role="status">Loading learning paths…</p>}
    {error && <p className="api-mode-notice" role="alert">{error.message}</p>}
    {data && (data.items.length
      ? <div className="featured-grid">{data.items.map((path) => <article className="article-card" key={path.id}>
          <div className="article-card-top"><span className="topic-label">Learning path</span><span className="row-topic">{path.itemCount ?? 0} steps</span></div>
          <h3><Link href={`/learning-paths/${path.slug}`}>{path.title}</Link></h3>
          <p className="article-summary">{path.description || 'A guided sequence of articles.'}</p>
          <span>{path.author?.name || 'Community'}{path.publishedAt ? ` · Published ${dateLabel(path.publishedAt)}` : ''}</span>
        </article>)}</div>
      : <div className="empty-state"><BookOpen size={24}/><h3>No learning paths yet</h3><p>Authors can assemble ordered article paths for readers.</p></div>)}
    <Link className="text-link" href="/explore">Explore articles<ArrowRight size={14}/></Link>
  </>
}

export function LearningPathDetailPage({ slug }: { slug: string }) {
  const wallet = useWalletSession()
  // Signed-in viewers use the /me endpoint: it resolves drafts for authors and
  // attaches per-user progress. Anonymous viewers use the public endpoint.
  const authed = useSWR(wallet.authenticated ? `/me/learning-paths/${slug}` : null, () => learningPathApi.getAuthed(slug), { revalidateOnFocus: false })
  const pub = useSWR(wallet.authenticated ? null : `/api/content/learning-paths/${slug}`, () => learningPathApi.get(slug), { revalidateOnFocus: false })
  const mine = useSWR(wallet.authenticated ? '/me/learning-paths' : null, () => learningPathApi.mine(), { revalidateOnFocus: false })
  const data = wallet.authenticated ? authed.data : pub.data
  const error = wallet.authenticated ? authed.error : pub.error
  const isLoading = wallet.authenticated ? authed.isLoading : pub.isLoading
  const mutate = wallet.authenticated ? authed.mutate : pub.mutate
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [manage, setManage] = useState(false)
  const [newArticle, setNewArticle] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key); setMessage('')
    try { await fn(); await mutate() }
    catch (err) { setMessage(err instanceof Error ? err.message : 'The action could not be completed.') }
    finally { setBusy(null) }
  }

  if (isLoading) return <p className="page-loading" role="status">Loading learning path…</p>
  if (error || !data) return <p className="api-mode-notice" role="alert">{error?.message || 'The learning path does not exist.'}</p>

  const path = data.path as LearningPath
  const items = path.items || []
  const progressByArticle = new Map((path.progress?.items || []).map((item) => [item.articleId, item.completed]))
  const isAuthor = Boolean(mine.data?.items.some((item) => item.id === path.id))
  const canManage = manage && isAuthor

  const toggleProgress = (articleSlug: string, articleId: string) => {
    if (!wallet.authenticated) { setMessage('Connect your wallet to track progress.'); return }
    const completed = !progressByArticle.get(articleId)
    void act(articleId, () => learningPathApi.setProgress(path.slug, articleSlug, completed))
  }

  return <>
    <div className="page-heading-row"><div>
      <span className="eyebrow">LEARNING PATH · {path.status.toUpperCase()}</span>
      <h1>{path.title}</h1>
      <p>{path.description || 'A guided sequence of articles.'}</p>
      <p className="row-topic">{path.author?.name || 'Community'}{path.progress ? ` · ${path.progress.completed}/${path.progress.total} completed` : ''}</p>
    </div>
      {path.status === 'published' && wallet.authenticated && path.progress && path.progress.total > 0 && (
        <span className="row-topic">{Math.round((path.progress.completed / path.progress.total) * 100)}% complete</span>
      )}
      {isAuthor && <button className="button button-outline" onClick={() => { setManage((v) => !v); setEditTitle(path.title); setEditDescription(path.description || '') }}>Manage</button>}
    </div>
    {message && <p className="api-mode-notice" role="alert">{message}</p>}

    {canManage && <section className="dashboard-card">
      <span className="eyebrow">AUTHOR TOOLS</span>
      <h3>Edit path</h3>
      <div className="explore-controls">
        <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} maxLength={160}/>
        <input value={editDescription} onChange={(e) => setEditDescription(e.target.value)} maxLength={1000}/>
        <button className="button button-dark" disabled={busy !== null} onClick={() => void act('meta', async () => {
          await learningPathApi.update(path.slug, { title: editTitle, description: editDescription })
          if (path.status === 'draft') await learningPathApi.update(path.slug, { status: 'published' })
        })}>Save & publish</button>
        {path.status !== 'archived' && <button className="button button-outline" disabled={busy !== null} onClick={() => void act('archive', () => learningPathApi.update(path.slug, { status: 'archived' }))}>Archive</button>}
      </div>
      <h3>Add article</h3>
      <div className="explore-controls">
        <input placeholder="Article slug" value={newArticle} onChange={(e) => setNewArticle(e.target.value)}/>
        <button className="button button-dark" disabled={busy !== null || !newArticle.trim()} onClick={() => void act('add', async () => { await learningPathApi.addItem(path.slug, { articleSlug: newArticle.trim() }); setNewArticle('') })}>Add step</button>
      </div>
    </section>}

    <section>
      <span className="eyebrow">STEPS</span>
      <h2>{items.length} article{items.length === 1 ? '' : 's'}</h2>
      {items.length ? <div className="recent-list">{items.map((item) => {
        const completed = progressByArticle.get(item.articleId) === true
        return <div className="activity-row" key={item.articleId}>
          <span className="row-topic" style={{ minWidth: 28 }}>{item.position}.</span>
          <Link className="row-main" href={`/articles/${item.articleSlug}`}>
            <b>{item.title}</b>
            <span>{item.note || item.summary}</span>
          </Link>
          {path.status === 'published' && <span className="explore-controls">
            <button className="button button-quiet" disabled={busy === item.articleId || !wallet.authenticated} onClick={() => toggleProgress(item.articleSlug, item.articleId)}>
              {completed ? <><Check size={14}/> Completed</> : 'Mark complete'}
            </button>
            {canManage && <button className="button button-quiet" disabled={busy !== null} onClick={() => void act(`rm-${item.articleId}`, () => learningPathApi.removeItem(path.slug, item.articleSlug))}>Remove</button>}
          </span>}
        </div>
      })}</div> : <div className="empty-state"><h3>No articles yet</h3><p>{canManage ? 'Add articles above to build the path.' : 'This path has no articles yet.'}</p></div>}
    </section>
    <Link className="text-link" href="/learning-paths">All learning paths<ArrowRight size={14}/></Link>
  </>
}
