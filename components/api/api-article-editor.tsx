'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import useSWR from 'swr'
import {
  articleWriteInputSchema,
  preparedPublicationSchema,
  publicationStatusResponseSchema,
  type ApiArticle,
  type PreparedPublication,
  type PublicationStatusResponse,
} from '@/lib/api-schemas'
import { appConfig } from '@/lib/app-config'
import { getWalletAdapter, type GnoWalletAccount } from '@/lib/wallet'
import { connectWalletSession, signInWithWallet, useWalletSession, withWalletUnlockRetry } from '@/lib/wallet-session'
import { useWalletUser } from '@/lib/account'
import { listUserDrafts, saveUserDraft } from '@/lib/account-data'
import { ApiEditorForm } from './api-editor-form'
import { AiAssistPanel } from './editor/AiAssistPanel'
import { ContributorLinkForm } from './contributor-link-form'
import { VerificationBadge } from '@/components/verification-badge'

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

async function fetchPublicationStatus(publicationId: string): Promise<PublicationStatusResponse> {
  const response = await fetch(`/api/content/publications/${encodeURIComponent(publicationId)}`, { cache: 'no-store' })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(body?.error?.message || 'Publication status could not be loaded.')
  return publicationStatusResponseSchema.parse(body)
}

function hashString(value: string) {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

type EditorSource = {
  title: string
  summary: string
  topic: string
  tags: string[]
  references: string[]
  content: string
}

function ApiArticleEditorFields({ slug, draftId, draft, source, articleMutate, draftsMutate }: {
  slug?: string
  draftId: string
  draft?: { id: string }
  source?: EditorSource
  articleMutate: () => Promise<unknown>
  draftsMutate: () => Promise<unknown>
}) {
  const apiHealth = useSWR<ApiHealth>('/api/content/status', fetchApiHealth)
  const [title, setTitle] = useState(source?.title || '')
  const [summary, setSummary] = useState(source?.summary || '')
  const [topic, setTopic] = useState(source?.topic || '')
  const [tags, setTags] = useState(source?.tags.join(', ') || '')
  const [references, setReferences] = useState(source?.references.join('\n') || '')
  const [content, setContent] = useState(source?.content || '')
  const [revisionSummary, setRevisionSummary] = useState('')
  const [preview, setPreview] = useState(false)
  const [notice, setNotice] = useState('')
  const [prepared, setPrepared] = useState<PreparedPublication | null>(null)
  const [publicationStatus, setPublicationStatus] = useState<PublicationStatusResponse | null>(null)
  const walletSession = useWalletSession()
  const walletAccount: GnoWalletAccount | null = walletSession.address ? { address: walletSession.address, chainId: walletSession.chainId || '' } : null
  const [busy, setBusy] = useState(false)
  const [showContributorLink, setShowContributorLink] = useState(false)
  const [idempotencySalt] = useState(() => crypto.randomUUID())
  const idempotencyKey = useMemo(() => `${idempotencySalt}-${hashString(JSON.stringify({ title, summary, topic, tags, references, content, revisionSummary }))}`, [title, summary, topic, tags, references, content, revisionSummary, idempotencySalt])

  const updateArticleField = (setter: (value: string) => void, value: string) => {
    setter(value)
    setPrepared(null)
    setPublicationStatus(null)
    setNotice('')
  }

  useEffect(() => {
    const publicationId = publicationStatus?.publicationId
    const status = publicationStatus?.status
    if (!publicationId || !status || !['awaiting-wallet', 'submitted', 'indexing'].includes(status)) return
    let cancelled = false
    const poll = async () => {
      try {
        const next = await fetchPublicationStatus(publicationId)
        if (cancelled) return
        setPublicationStatus(next)
        if (next.status === 'confirmed') {
          setNotice('Publication confirmed on-chain and indexed by Decipedia.')
          if (slug) void articleMutate()
          void draftsMutate()
        } else if (next.status === 'failed') {
          setNotice(next.failureMessage || 'Publication verification failed.')
        } else if (next.status === 'expired') {
          setNotice('The publication intent expired before the transaction was confirmed.')
        }
      } catch {
        // Keep the last known status; the next interval can retry.
      }
    }
    const timer = window.setInterval(() => void poll(), 4000)
    void poll()
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [articleMutate, draftsMutate, publicationStatus?.publicationId, publicationStatus?.status, slug])

  const values = { title, summary, topic, tags: tags.split(',').map((item) => item.trim()).filter(Boolean), references: references.split('\n').map((item) => item.trim()).filter(Boolean), content }
  const saveDraft = async () => {
    const parsed = articleWriteInputSchema.safeParse(values)
    if (!parsed.success) { setNotice(parsed.error.issues[0]?.message || 'Complete the required fields before saving.'); return }
    setBusy(true)
    try {
      await saveUserDraft({ id: draft?.id || draftId, ...parsed.data, article_slug: slug || null })
      await draftsMutate()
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
      const adapter = getWalletAdapter()
      if (!adapter.isAvailable()) { setNotice('Connect your Adena wallet before preparing publication.'); return }
      const account = walletAccount || await connectWalletSession()
      await saveUserDraft({ id: draft?.id || draftId, ...parsed.data, article_slug: slug || null })
      await draftsMutate()
      const response = await fetch('/api/content/publications/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: slug ? 'article-revision' : 'article-create',
          walletAddress: account.address,
          ...(slug ? { articleSlug: slug, revisionSummary: revisionSummary.trim() } : {}),
          idempotencyKey,
          article: parsed.data,
        }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error?.message || 'Publication preparation failed.')
      setPrepared(preparedPublicationSchema.parse(body))
      setPublicationStatus(null)
      setNotice('Review the transaction, then approve it in Adena.')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Publication could not be prepared.'
      if (/contributor profile/i.test(message)) setShowContributorLink(true)
      setNotice(message)
    }
    finally { setBusy(false) }
  }

  const connectWallet = async () => {
    setBusy(true)
    setNotice('')
    try {
      await connectWalletSession()
      setNotice('Adena wallet connected.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'The wallet could not be connected.') }
    finally { setBusy(false) }
  }

  const signAndBroadcast = async () => {
    if (!prepared) return
    setBusy(true)
    setNotice('')
    try {
      const adapter = getWalletAdapter()
      if (!adapter.isAvailable()) throw new Error('Adena wallet is not installed.')
      const account = walletAccount || await connectWalletSession()
      if (account.chainId !== prepared.transaction.chainId) {
        throw new Error(`Wrong network. Expected ${prepared.transaction.chainId}, got ${account.chainId}.`)
      }
      if (account.address.toLowerCase() !== prepared.expectedWalletAddress.toLowerCase()) {
        throw new Error('The connected wallet does not match the contributor wallet linked to this publication.')
      }
      const result = await withWalletUnlockRetry(() => adapter.publishArticle({
        chainId: prepared.transaction.chainId,
        rpcUrl: prepared.transaction.rpcUrl,
        realmPath: prepared.transaction.realmPath,
        functionName: prepared.transaction.functionName,
        args: prepared.transaction.args,
        memo: prepared.transaction.memo,
      }))
      const response = await fetch(`/api/content/publications/${encodeURIComponent(prepared.publicationId)}/submission`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionHash: result.transactionHash, chainId: prepared.transaction.chainId }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        if (response.status === 409) {
          const existing = await fetchPublicationStatus(prepared.publicationId)
          setPublicationStatus(existing)
          setNotice(existing.transactionHash
            ? 'This publication was already submitted. Decipedia is using the existing transaction and waiting for verification.'
            : body?.error?.message || 'This publication is already being processed.')
          return
        }
        throw new Error(body?.error?.message || 'The transaction hash could not be submitted.')
      }
      setPublicationStatus(publicationStatusResponseSchema.parse(body))
      setNotice('Transaction submitted. Decipedia is waiting for independent chain verification.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'The wallet transaction could not be submitted.') }
    finally { setBusy(false) }
  }

  const publicationSlug = prepared?.transaction.args[0] || publicationStatus?.articleSlug || slug || ''
  const transactionUrl = publicationStatus?.explorerUrl || (publicationStatus?.transactionHash && appConfig.rpcUrl
    ? `${appConfig.rpcUrl.replace(/\/$/, '')}/tx?hash=0x${encodeURIComponent(publicationStatus.transactionHash)}`
    : null)
  const canPublish = Boolean(prepared && publicationStatus?.status !== 'confirmed')
  return <section className="article-editor"><div className="page-intro"><div className="page-heading"><span className="eyebrow">{slug ? 'PROPOSE A REVISION' : 'CONTRIBUTE'}</span><h1>{slug ? 'Edit article' : 'Create an article'}</h1><p>{slug ? 'Your changes remain a private draft until the publication flow is confirmed.' : 'Write a new contribution and save it privately before publication.'}</p></div></div>
    {notice && <p role="status" className="api-mode-notice">{notice}</p>}
    <section className="api-mode-notice contributor-link-panel"><span className="eyebrow">CONTRIBUTOR PROFILE</span>{showContributorLink ? <ContributorLinkForm /> : <><p>Publishing requires a linked contributor profile so your work is attributed correctly.</p><button className="button button-outline" type="button" onClick={() => setShowContributorLink(true)}>Link contributor profile</button></>}</section>
    {(!apiHealth.data?.healthy || apiHealth.error) && <section className="api-mode-notice" role="status"><h2>Publication preparation unavailable</h2><p>{apiHealth.error?.message || (apiHealth.isLoading ? 'Checking content API health…' : 'The backend is not healthy. You can still save drafts.')}</p><button className="button button-outline" type="button" onClick={() => void apiHealth.mutate()}>Retry health check</button></section>}
    <ApiEditorForm values={{ title, summary, topic, tags, references, content, revisionSummary }} onChange={(field, value) => { const setters = { title: setTitle, summary: setSummary, topic: setTopic, tags: setTags, references: setReferences, content: setContent, revisionSummary: setRevisionSummary }; updateArticleField(setters[field], value) }} isRevision={Boolean(slug)} preview={preview} onTogglePreview={() => setPreview((current) => !current)} busy={busy} canPrepare={!apiHealth.isLoading && Boolean(apiHealth.data?.healthy) && !apiHealth.error} onSave={() => void saveDraft()} onPrepare={() => void preparePublication()} />
    <AiAssistPanel draftId={draft?.id || draftId} getContent={() => content} onApplied={(text) => updateArticleField(setContent, text)} />
    {prepared && <section className="api-mode-notice" aria-labelledby="publication-review-title"><span className="eyebrow">REVIEW TRANSACTION</span><h2 id="publication-review-title">Approve publication in Adena</h2><dl><div><dt>Article</dt><dd>{title || 'Untitled article'} <code>/{publicationSlug}</code></dd></div><div><dt>Wallet</dt><dd>{walletAccount ? <code>{walletAccount.address}</code> : 'Not connected'}{walletAccount && walletAccount.address.toLowerCase() !== prepared.expectedWalletAddress.toLowerCase() ? <> · must sign with <code>{prepared.expectedWalletAddress}</code></> : null}</dd></div><div><dt>Network</dt><dd><code>{prepared.transaction.chainId}</code>{appConfig.networkConfigured && appConfig.chainId ? ` · ${appConfig.network}` : ''}</dd></div><div><dt>Realm</dt><dd><code>{prepared.transaction.realmPath}</code></dd></div><div><dt>Function</dt><dd><code>PublishArticle</code> · {prepared.transaction.args.length} arguments</dd></div><div><dt>Content hash</dt><dd><code>{prepared.contentHash}</code></dd></div><div><dt>Expires</dt><dd>{new Date(prepared.expiresAt).toLocaleString()}</dd></div></dl><div className="history-header"><button className="button button-outline" type="button" disabled={busy} onClick={() => void connectWallet()}>{walletAccount ? 'Reconnect wallet' : 'Connect Adena wallet'}</button><button className="button button-dark" type="button" disabled={busy || !walletAccount || Boolean(publicationStatus && ['submitted', 'indexing', 'confirmed'].includes(publicationStatus.status))} onClick={() => void signAndBroadcast()}>{busy ? 'Submitting…' : 'Sign and broadcast'}</button></div><details className="publication-args"><summary>Exact contract arguments</summary><pre>{prepared.transaction.args.map((arg, index) => `${index}: ${arg}`).join('\n')}</pre></details><p>Adena will ask you to approve the exact contract call. Publication is not confirmed until the indexer verifies the transaction and realm state.</p></section>}
    {publicationStatus && <section className="api-mode-notice" aria-live="polite"><span className="eyebrow">PUBLICATION STATUS</span><h2>{publicationStatus.status} <VerificationBadge status={publicationStatus.verificationStatus} /></h2><p>Transaction: <code>{publicationStatus.transactionHash || 'pending'}</code></p>{publicationStatus.revisionId && <p>Revision: <code>{publicationStatus.revisionId}</code></p>}{transactionUrl && <a className="button button-outline" href={transactionUrl} target="_blank" rel="noreferrer">View transaction</a>}</section>}
  </section>
}

export function ApiArticleEditor({ slug }: { slug?: string }) {
  const searchParams = useSearchParams()
  const requestedDraft = searchParams.get('draft')
  const [draftId] = useState(() => requestedDraft || crypto.randomUUID())
  const [signInError, setSignInError] = useState('')
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)
  const currentUser = useWalletUser()
  const walletSession = useWalletSession()
  const drafts = useSWR(currentUser ? ['api-editor-drafts', currentUser.id] : null, listUserDrafts)
  const article = useSWR(slug ? ['api-editor-article', slug] : null, () => fetchArticle(slug!))
  const draft = useMemo(() => {
    if (!drafts.data) return undefined
    if (requestedDraft) return drafts.data.find((item) => item.id === requestedDraft)
    if (slug) return drafts.data.find((item) => item.article_slug === slug)
    return undefined
  }, [drafts.data, requestedDraft, slug])
  const source = draft || article.data
  const sourceKey = source
    ? JSON.stringify({ kind: draft ? 'draft' : 'article', id: draft?.id || slug || '', title: source.title, summary: source.summary, topic: source.topic, tags: source.tags, references: source.references, content: source.content })
    : 'empty'

  if (!mounted) return <p className="page-loading" role="status">Loading your editor…</p>

  const signInPrompt = !currentUser
  const connectPrompt = async () => {
    setSignInError('')
    try {
      if (!walletSession.address) await connectWalletSession()
      await signInWithWallet()
    } catch (error) { setSignInError(error instanceof Error ? error.message : 'Sign-in failed. Try again.') }
  }
  if (signInPrompt) return <section className="api-mode-notice" role="status"><span className="eyebrow">WALLET REQUIRED</span><h2>{walletSession.address ? 'Sign in to write' : 'Connect your wallet to write'}</h2><p>Drafts are private and saved to your wallet address. Sign-in verifies your wallet with a one-time on-chain signature; your session lasts 7 days.</p>{signInError && <p role="alert" className="api-mode-notice">{signInError}</p>}<button className="button button-dark" type="button" onClick={() => void connectPrompt()}>{walletSession.address ? 'Sign in' : 'Connect wallet'}</button></section>
  if (article.isLoading || drafts.isLoading) return <p className="page-loading" role="status">Loading your editor…</p>
  if (article.error) return <section className="api-mode-notice" role="alert"><h2>Article could not be loaded</h2><p>{article.error.message}</p><button className="button button-outline" onClick={() => void article.mutate()}>Retry</button></section>

  return <ApiArticleEditorFields key={sourceKey} slug={slug} draftId={draftId} draft={draft} source={source} articleMutate={article.mutate} draftsMutate={drafts.mutate} />
}
