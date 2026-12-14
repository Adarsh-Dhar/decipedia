'use client'

import { useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import type { ApiArticle, PreparedPublication, PublicationStatusResponse } from '@/lib/api-schemas'
import { preparedPublicationSchema, publicationStatusResponseSchema } from '@/lib/api-schemas'
import { getWalletAdapter } from '@/lib/wallet'
import { connectWalletSession, useWalletSession, withWalletUnlockRetry } from '@/lib/wallet-session'

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null
  if (!response.ok) throw new Error(payload?.error?.message || `The request failed (${response.status}).`)
  return payload as T
}

// Fork editor: pre-fills the form with the source article's current revision
// and publishes the result as a NEW article via the on-chain ForkArticle
// entrypoint. The fork origin is recorded immutably in realm state.
export function ForkArticleEditor({ article, sourceSlug, onForked }: {
  article: ApiArticle
  sourceSlug: string
  onForked: (slug: string) => void
}) {
  const walletSession = useWalletSession()
  const [open, setOpen] = useState(false)
  const [articleSlug, setArticleSlug] = useState('')
  const [title, setTitle] = useState(`${article.title} (fork)`)
  const [summary, setSummary] = useState(article.summary)
  const [topic, setTopic] = useState(article.topic)
  const [tags, setTags] = useState(article.tags.join(', '))
  const [references, setReferences] = useState(article.references.join('\n'))
  const [content, setContent] = useState(article.content)
  const [prepared, setPrepared] = useState<PreparedPublication | null>(null)
  const [status, setStatus] = useState<PublicationStatusResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const prepare = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const account = walletSession.address ? { address: walletSession.address, chainId: walletSession.chainId || '' } : await connectWalletSession()
      const result = await postJson<PreparedPublication>('/api/content/publications/prepare', {
        kind: 'article-fork',
        walletAddress: account.address,
        sourceSlug,
        articleSlug: articleSlug.trim() || undefined,
        article: {
          title: title.trim(),
          summary: summary.trim(),
          topic: topic.trim(),
          tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
          references: references.split('\n').map((reference) => reference.trim()).filter(Boolean),
          content: content.trim(),
        },
        revisionSummary: `Forked from ${sourceSlug}`,
        idempotencyKey: `fork-${sourceSlug}-${crypto.randomUUID()}`,
      })
      setPrepared(preparedPublicationSchema.parse(result))
      setNotice('Review the transaction, then approve it in your wallet.')
    } catch (prepareError) {
      setError(prepareError instanceof Error ? prepareError.message : 'The fork could not be prepared.')
    } finally {
      setBusy(false)
    }
  }

  const signAndBroadcast = async () => {
    if (!prepared || busy) return
    setBusy(true)
    setError('')
    try {
      const adapter = getWalletAdapter()
      if (!adapter.isAvailable()) throw new Error('A compatible wallet is not installed.')
      const account = walletSession.address ? { address: walletSession.address, chainId: walletSession.chainId || '' } : await connectWalletSession()
      if (account.chainId !== prepared.transaction.chainId) {
        throw new Error(`Wrong network. Expected ${prepared.transaction.chainId}, got ${account.chainId}.`)
      }
      if (account.address.toLowerCase() !== prepared.expectedWalletAddress.toLowerCase()) {
        throw new Error('The connected wallet does not match the account that prepared this fork.')
      }
      const result = await withWalletUnlockRetry(() => adapter.publishArticle({
        chainId: prepared.transaction.chainId,
        rpcUrl: prepared.transaction.rpcUrl,
        realmPath: prepared.transaction.realmPath,
        functionName: prepared.transaction.functionName,
        args: prepared.transaction.args,
        memo: prepared.transaction.memo,
      }))
      const submitted = await postJson<PublicationStatusResponse>(`/api/content/publications/${encodeURIComponent(prepared.publicationId)}/submission`, {
        transactionHash: result.transactionHash,
        chainId: prepared.transaction.chainId,
      })
      setStatus(publicationStatusResponseSchema.parse(submitted))
      setNotice('Fork submitted. Waiting for independent chain verification.')
    } catch (signError) {
      setError(signError instanceof Error ? signError.message : 'The wallet transaction could not be submitted.')
    } finally {
      setBusy(false)
    }
  }

  const publicationId = status?.publicationId
  const publicationState = status?.status
  useSWR(
    publicationId && publicationState && ['awaiting-wallet', 'submitted', 'indexing'].includes(publicationState) ? ['fork-status', publicationId] : null,
    async () => {
      const response = await fetch(`/api/content/publications/${encodeURIComponent(publicationId!)}`, { cache: 'no-store' })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error?.message || 'Publication status could not be loaded.')
      return publicationStatusResponseSchema.parse(body)
    },
    {
      refreshInterval: (latest) => (latest && ['awaiting-wallet', 'submitted', 'indexing'].includes(latest.status) ? 4000 : 0),
      onSuccess: (latest) => {
        setStatus(latest)
        if (latest.status === 'confirmed') {
          setNotice('Fork published on-chain and indexed.')
          if (latest.articleSlug) onForked(latest.articleSlug)
        } else if (latest.status === 'failed') {
          setError(latest.failureMessage || 'The fork transaction failed verification.')
        }
      },
    },
  )

  if (status?.status === 'confirmed' && status.articleSlug) {
    return <p className="api-mode-notice" role="status">
      Fork published: <Link href={`/articles/${encodeURIComponent(status.articleSlug)}`}>{status.articleSlug}</Link>
    </p>
  }

  if (!open) {
    return <button className="button button-dark" type="button" onClick={() => setOpen(true)}>Fork this article</button>
  }

  return <div className="fork-article-editor">
    <h3>Fork <code>{sourceSlug}</code></h3>
    <p className="proposal-meta">Creates a new article owned by you. The fork relationship is recorded on-chain and cannot be changed later.</p>
    <label className="review-summary-field"><span>New article slug (optional)</span>
      <input value={articleSlug} onChange={(event) => setArticleSlug(event.target.value)} placeholder="auto-generated from title" maxLength={160} />
    </label>
    <label className="review-summary-field"><span>Title</span>
      <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} />
    </label>
    <label className="review-summary-field"><span>Summary</span>
      <textarea value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={320} rows={2} />
    </label>
    <label className="review-summary-field"><span>Topic</span>
      <input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={120} />
    </label>
    <label className="review-summary-field"><span>Tags (comma separated)</span>
      <input value={tags} onChange={(event) => setTags(event.target.value)} />
    </label>
    <label className="review-summary-field"><span>References (one per line)</span>
      <textarea value={references} onChange={(event) => setReferences(event.target.value)} rows={3} />
    </label>
    <label className="review-summary-field"><span>Content (Markdown)</span>
      <textarea value={content} onChange={(event) => setContent(event.target.value)} rows={14} />
    </label>
    {prepared && <div className="api-mode-notice">
      <p>Fork will call <code>{prepared.transaction.functionName}</code> with hash <code>{prepared.contentHash.slice(0, 16)}…</code>.</p>
      <button className="button button-dark" type="button" disabled={busy} onClick={() => void signAndBroadcast()}>{busy ? 'Submitting…' : 'Sign and broadcast fork'}</button>
    </div>}
    {status && <p className="api-mode-notice" role="status">Fork status: <b>{status.status}</b></p>}
    {notice && !error && <p className="api-mode-notice" role="status">{notice}</p>}
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <div className="proposal-actions">
      {!prepared && <button className="button button-dark" type="button" disabled={busy} onClick={() => void prepare()}>{busy ? 'Preparing…' : 'Prepare fork'}</button>}
      <button className="button button-quiet" type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
    </div>
  </div>
}

export function ForkArticleButton({ article }: { article: ApiArticle }) {
  return <ForkArticleEditor article={article} sourceSlug={article.slug} onForked={() => undefined} />
}
