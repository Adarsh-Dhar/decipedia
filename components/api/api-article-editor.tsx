'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import { articleWriteInputSchema, preparedPublicationSchema, type ApiArticle } from '@/lib/api-schemas'
import { getCurrentUser } from '@/lib/supabase/auth'
import { listUserDrafts, saveUserDraft } from '@/lib/supabase/data'

async function fetchArticle(slug: string) {
  const response = await fetch(`/api/content/articles/${encodeURIComponent(slug)}`, { cache: 'no-store' })
  if (!response.ok) throw new Error(response.status === 404 ? 'This published article could not be found.' : 'The published article could not be loaded.')
  return (await response.json() as { article: ApiArticle }).article
}

type ApiHealth = { configured: boolean; reachable: boolean; healthy: boolean; status: string }

async function fetchApiHealth(): Promise<ApiHealth> {
  const response = await fetch('/api/content/status', { cache: 'no-store' })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error?.message || 'The content API health check failed.')
  return body as ApiHealth
}

export function ApiArticleEditor({ slug }: { slug?: string }) {
  const searchParams = useSearchParams()
  const requestedDraft = searchParams.get('draft')
  const [draftId] = useState(() => requestedDraft || crypto.randomUUID())
  const apiHealth = useSWR<ApiHealth>('/api/content/status', fetchApiHealth)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [topic, setTopic] = useState('')
  const [tags, setTags] = useState('')
  const [references, setReferences] = useState('')
  const [content, setContent] = useState('')
  const [revisionSummary, setRevisionSummary] = useState('')
  const [preview, setPreview] = useState(false)
  const [notice, setNotice] = useState('')
  const [prepared, setPrepared] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [title, summary, topic, tags, references, content, revisionSummary])
  const currentUser = useSWR('api-editor-current-user', getCurrentUser)
  const drafts = useSWR(currentUser.data ? ['api-editor-drafts', currentUser.data.id] : null, listUserDrafts)
  const article = useSWR(slug ? ['api-editor-article', slug] : null, () => fetchArticle(slug!))
  const draft = useMemo(() => {
    if (!drafts.data) return undefined
    if (requestedDraft) return drafts.data.find((item) => item.id === requestedDraft)
    if (slug) return drafts.data.find((item) => item.article_slug === slug)
    return undefined
  }, [drafts.data, requestedDraft, slug])

  const updateArticleField = (setter: (value: string) => void, value: string) => {
    setter(value)
    setPrepared(null)
    setNotice('')
  }

  useEffect(() => {
    const source = draft || article.data
    if (!source) return
    setTitle(source.title)
    setSummary(source.summary)
    setTopic(source.topic)
    setTags(source.tags.join(', '))
    setReferences(source.references.join('\n'))
    setContent(source.content)
  }, [article.data, draft])

  const signInPrompt = !currentUser.isLoading && !currentUser.data
  if (currentUser.error) return <section className="api-mode-notice" role="alert"><h2>Account could not be loaded</h2><p>{currentUser.error.message}</p></section>
  if (signInPrompt) return <section className="api-mode-notice" role="status"><span className="eyebrow">SIGN IN REQUIRED</span><h2>Sign in to write</h2><p>Drafts are private and saved to your Supabase account.</p><Link className="button button-dark" href={`/auth/login?next=${encodeURIComponent(slug ? `/articles/${slug}/edit` : '/articles/new')}`}>Sign in</Link></section>
  if (article.isLoading || drafts.isLoading) return <p className="page-loading" role="status">Loading your editor…</p>
  if (article.error) return <section className="api-mode-notice" role="alert"><h2>Article could not be loaded</h2><p>{article.error.message}</p><button className="button button-outline" onClick={() => void article.mutate()}>Retry</button></section>

  const values = { title, summary, topic, tags: tags.split(',').map((item) => item.trim()).filter(Boolean), references: references.split('\n').map((item) => item.trim()).filter(Boolean), content }
  const saveDraft = async () => {
    const parsed = articleWriteInputSchema.safeParse(values)
    if (!parsed.success) { setNotice(parsed.error.issues[0]?.message || 'Complete the required fields before saving.'); return }
    setBusy(true)
    try {
      await saveUserDraft({ id: draft?.id || draftId, ...parsed.data, article_slug: slug || null })
      await drafts.mutate()
      setNotice('Draft saved privately to your account.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Your draft could not be saved.') }
    finally { setBusy(false) }
  }
  const preparePublication = async () => {
    if (apiHealth.error || !apiHealth.data?.healthy) {
      setNotice('Publication preparation is unavailable while the content API is unhealthy. Your draft can still be saved.')
      return
    }
    const parsed = articleWriteInputSchema.safeParse(values)
    if (!parsed.success) { setNotice(parsed.error.issues[0]?.message || 'Complete the required fields before preparing publication.'); return }
    if (slug && !revisionSummary.trim()) { setNotice('Add a revision summary before preparing this change.'); return }
    setBusy(true)
    setNotice('')
    try {
      await saveUserDraft({ id: draft?.id || draftId, ...parsed.data, article_slug: slug || null })
      await drafts.mutate()
      const response = await fetch('/api/content/publications/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: slug ? 'article-revision' : 'article-create',
          ...(slug ? { articleSlug: slug, revisionSummary: revisionSummary.trim() } : {}),
          idempotencyKey,
          article: parsed.data,
        }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error?.message || 'Publication preparation failed.')
      setPrepared(preparedPublicationSchema.parse(body))
      setNotice('Review the prepared transaction. Wallet confirmation is not available in this version.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Publication could not be prepared.') }
    finally { setBusy(false) }
  }

  const publication = prepared as { publicationId: string; contentHash: string; transaction: { chainId: string; realmPath: string; txLink: string }; expiresAt: string } | null
  return <section className="article-editor"><div className="page-intro"><div className="page-heading"><span className="eyebrow">{slug ? 'PROPOSE A REVISION' : 'CONTRIBUTE'}</span><h1>{slug ? 'Edit article' : 'Create an article'}</h1><p>{slug ? 'Your changes remain a private draft until the publication flow is confirmed.' : 'Write a new contribution and save it privately before publication.'}</p></div></div>
    {notice && <p role="status" className="api-mode-notice">{notice}</p>}
    {(!apiHealth.data?.healthy || apiHealth.error) && <section className="api-mode-notice" role="status"><h2>Publication preparation unavailable</h2><p>{apiHealth.error?.message || (apiHealth.isLoading ? 'Checking content API health…' : 'The backend is not healthy. You can still save drafts.')}</p><button className="button button-outline" type="button" onClick={() => void apiHealth.mutate()}>Retry health check</button></section>}
    <div className="explore-controls"><label>Title<input value={title} onChange={(event) => updateArticleField(setTitle, event.target.value)} maxLength={160}/></label><label>Summary<input value={summary} onChange={(event) => updateArticleField(setSummary, event.target.value)} maxLength={320}/></label><label>Topic<input value={topic} onChange={(event) => updateArticleField(setTopic, event.target.value)}/></label><label>Tags<input value={tags} onChange={(event) => updateArticleField(setTags, event.target.value)} placeholder="comma, separated, tags"/></label><label>References<textarea value={references} onChange={(event) => updateArticleField(setReferences, event.target.value)} placeholder="One URL per line" rows={3}/></label>{slug && <label>Revision summary<input value={revisionSummary} onChange={(event) => updateArticleField(setRevisionSummary, event.target.value)} maxLength={500} required/></label>}</div>
    <div className="history-header"><button className="button button-outline" type="button" onClick={() => setPreview((current) => !current)}>{preview ? 'Edit markdown' : 'Preview'}</button><button className="button button-outline" type="button" disabled={busy} onClick={() => void saveDraft()}>{busy ? 'Saving…' : 'Save draft'}</button><button className="button button-dark" type="button" disabled={busy || apiHealth.isLoading || !apiHealth.data?.healthy || Boolean(apiHealth.error)} onClick={() => void preparePublication()}>{busy ? 'Preparing…' : 'Prepare publication'}</button></div>
    {preview ? <article className="article-body"><h2>{title || 'Untitled article'}</h2><p>{summary}</p><pre>{content || 'Markdown preview will appear here.'}</pre></article> : <label>Markdown content<textarea value={content} onChange={(event) => updateArticleField(setContent, event.target.value)} rows={18} placeholder="Write your article in Markdown…"/></label>}
    {publication && <section className="api-mode-notice" aria-labelledby="publication-review-title"><span className="eyebrow">AWAITING WALLET</span><h2 id="publication-review-title">Review publication details</h2><p>Content hash: <code>{publication.contentHash}</code></p><p>Required chain: <code>{publication.transaction.chainId}</code></p><p>Realm: <code>{publication.transaction.realmPath}</code></p><p>Expires: {new Date(publication.expiresAt).toLocaleString()}</p><a className="button button-outline" href={publication.transaction.txLink} target="_blank" rel="noreferrer">View transaction details</a><p>Wallet signing is unavailable. No transaction was submitted and this content is not published.</p></section>}
  </section>
}
