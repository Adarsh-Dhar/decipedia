'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import type { ApiArticle, ApiArticleProposals, ApiEditProposal, ApiProposalReview, PreparedPublication, PublicationStatusResponse } from '@/lib/api-schemas'
import { preparedPublicationSchema, publicationStatusResponseSchema } from '@/lib/api-schemas'
import { getWalletAdapter } from '@/lib/wallet'
import { connectWalletSession, useWalletSession, withWalletUnlockRetry } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'
import { fetchJson } from '../reviews/review-inbox'
import { dateLabel } from '../reviews/article-review-page'

const STATUS_LABEL: Record<string, string> = {
  open: 'Open', approved: 'Approved', rejected: 'Rejected', merged: 'Merged', withdrawn: 'Withdrawn', stale: 'Stale',
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`proposal-status proposal-status-${status}`}>{STATUS_LABEL[status] || status}</span>
}

function VerdictBadge({ verdict }: { verdict: string }) {
  return <span className={`review-verdict review-verdict-${verdict}`}>{verdict.replaceAll('_', ' ')}</span>
}

function ProposalReviews({ reviews }: { reviews: ApiProposalReview[] }) {
  if (!reviews.length) return <p className="review-empty">No reviews yet.</p>
  return <ul className="proposal-review-list">
    {reviews.map((review) => <li key={review.id}>
      <div className="proposal-review-head">
        <VerdictBadge verdict={review.verdict} />
        <span>{review.reviewer ? `@${review.reviewer.username}` : 'Contributor'}</span>
        {review.createdAt && <time>{dateLabel(review.createdAt)}</time>}
      </div>
      {review.body && <p>{review.body}</p>}
      {(review.accuracyOk !== null || review.sourcesOk !== null || review.qualityOk !== null) && (
        <p className="proposal-review-flags">
          {review.accuracyOk !== null && <span>Accuracy {review.accuracyOk ? '✓' : '✗'}</span>}
          {review.sourcesOk !== null && <span>Sources {review.sourcesOk ? '✓' : '✗'}</span>}
          {review.qualityOk !== null && <span>Quality {review.qualityOk ? '✓' : '✗'}</span>}
        </p>
      )}
    </li>)}
  </ul>
}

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

function ProposalReviewForm({ proposal, onSubmitted }: { proposal: ApiEditProposal; onSubmitted: () => void }) {
  const [verdict, setVerdict] = useState<'approved' | 'changes_requested' | 'rejected'>('approved')
  const [body, setBody] = useState('')
  const [accuracyOk, setAccuracyOk] = useState<boolean | null>(null)
  const [sourcesOk, setSourcesOk] = useState<boolean | null>(null)
  const [qualityOk, setQualityOk] = useState<boolean | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      await postJson(`/api/content/me/proposals/${encodeURIComponent(proposal.id)}/reviews`, {
        verdict, body, accuracyOk, sourcesOk, qualityOk,
      })
      setBody('')
      onSubmitted()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Your review could not be submitted.')
    } finally {
      setPending(false)
    }
  }

  const flagSelect = (value: boolean | null, set: (v: boolean | null) => void, label: string) => (
    <label className="select-wrap"><span>{label}</span>
      <select value={value === null ? '' : String(value)} onChange={(event) => set(event.target.value === '' ? null : event.target.value === 'true')}>
        <option value="">No opinion</option>
        <option value="true">Pass</option>
        <option value="false">Fail</option>
      </select>
    </label>
  )

  return <div className="review-submit-form">
    <label className="select-wrap"><span className="sr-only">Verdict</span>
      <select value={verdict} onChange={(event) => setVerdict(event.target.value as typeof verdict)}>
        <option value="approved">Approve</option>
        <option value="changes_requested">Request changes</option>
        <option value="rejected">Reject</option>
      </select>
    </label>
    <label className="review-summary-field"><span className="sr-only">Review notes</span>
      <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={4000} rows={2} placeholder="Optional review notes…" />
    </label>
    <div className="proposal-review-flags-input">
      {flagSelect(accuracyOk, setAccuracyOk, 'Accuracy')}
      {flagSelect(sourcesOk, setSourcesOk, 'Sources')}
      {flagSelect(qualityOk, setQualityOk, 'Quality')}
    </div>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <button className="button button-dark" type="button" disabled={pending} onClick={() => void submit()}>{pending ? 'Submitting…' : 'Submit review'}</button>
  </div>
}

function MergeProposalButton({ proposal, onMerged }: { proposal: ApiEditProposal; onMerged: () => void }) {
  const walletSession = useWalletSession()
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
      const result = await postJson<PreparedPublication>(`/api/content/me/proposals/${encodeURIComponent(proposal.id)}/merge`, {
        idempotencyKey: `merge-${proposal.id}-${crypto.randomUUID()}`,
        walletAddress: account.address,
      })
      setPrepared(preparedPublicationSchema.parse(result))
      setNotice('Review the transaction, then approve it in your wallet.')
    } catch (prepareError) {
      setError(prepareError instanceof Error ? prepareError.message : 'The merge could not be prepared.')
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
        throw new Error('The connected wallet does not match the account that prepared this merge.')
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
      setNotice('Merge submitted. Waiting for independent chain verification.')
    } catch (signError) {
      setError(signError instanceof Error ? signError.message : 'The wallet transaction could not be submitted.')
    } finally {
      setBusy(false)
    }
  }

  // Poll publication status after submission.
  const publicationId = status?.publicationId
  const publicationState = status?.status
  useSWR(
    publicationId && publicationState && ['awaiting-wallet', 'submitted', 'indexing'].includes(publicationState) ? ['proposal-merge-status', publicationId] : null,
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
          setNotice('Proposal merged on-chain and indexed.')
          onMerged()
        } else if (latest.status === 'failed') {
          setError(latest.failureMessage || 'The merge transaction failed verification.')
        }
      },
    },
  )

  if (status?.status === 'confirmed') {
    return <p className="api-mode-notice" role="status">{notice || 'Proposal merged.'}</p>
  }

  return <div className="proposal-merge">
    {!prepared && <button className="button button-dark" type="button" disabled={busy} onClick={() => void prepare()}>{busy ? 'Preparing…' : 'Prepare merge'}</button>}
    {prepared && (
      <div className="api-mode-notice">
        <p>Merge <code>{proposal.title}</code> as a reviewed revision signed by the article owner.</p>
        <p>Function <code>{prepared.transaction.functionName}</code> · hash <code>{prepared.contentHash.slice(0, 16)}…</code></p>
        <button className="button button-dark" type="button" disabled={busy} onClick={() => void signAndBroadcast()}>{busy ? 'Submitting…' : 'Sign and broadcast merge'}</button>
      </div>
    )}
    {status && <p className="api-mode-notice" role="status">Merge status: <b>{status.status}</b></p>}
    {notice && !error && <p className="api-mode-notice" role="status">{notice}</p>}
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
  </div>
}

function ProposalCard({ proposal, reviewable, mine, onChanged }: {
  proposal: ApiEditProposal
  reviewable: boolean
  mine: boolean
  onChanged: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const [error, setError] = useState('')

  const withdraw = async () => {
    if (withdrawing) return
    setWithdrawing(true)
    setError('')
    try {
      await postJson(`/api/content/me/proposals/${encodeURIComponent(proposal.id)}/withdraw`, {})
      onChanged()
    } catch (withdrawError) {
      setError(withdrawError instanceof Error ? withdrawError.message : 'The proposal could not be withdrawn.')
    } finally {
      setWithdrawing(false)
    }
  }

  const live = ['open', 'approved'].includes(proposal.status)
  return <section className="review-request-card proposal-card">
    <div className="proposal-card-head">
      <div>
        <h3>{proposal.title}</h3>
        <p className="proposal-meta">
          {proposal.proposer ? `@${proposal.proposer.username}` : 'Contributor'}
          {proposal.createdAt && <> · {dateLabel(proposal.createdAt)}</>}
          {proposal.baseRevisionNumber != null && <> · based on revision {proposal.baseRevisionNumber}</>}
        </p>
      </div>
      <StatusBadge status={proposal.status} />
    </div>
    {proposal.stale && <p className="api-mode-notice" role="status">This proposal is stale — the article has a newer revision.</p>}
    {proposal.summary && <p>{proposal.summary}</p>}
    {proposal.rationale && <p className="proposal-rationale"><b>Rationale:</b> {proposal.rationale}</p>}
    <button className="button button-quiet" type="button" onClick={() => setExpanded((value) => !value)}>{expanded ? 'Hide proposed content' : 'Show proposed content'}</button>
    {expanded && <pre className="proposal-content">{proposal.content}</pre>}
    <ProposalReviews reviews={proposal.reviews} />
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <div className="proposal-actions">
      {reviewable && proposal.status === 'open' && <ProposalReviewForm proposal={proposal} onSubmitted={onChanged} />}
      {mine && live && <button className="button button-outline" type="button" disabled={withdrawing} onClick={() => void withdraw()}>{withdrawing ? 'Withdrawing…' : 'Withdraw'}</button>}
      {proposal.status === 'approved' && <MergeProposalButton proposal={proposal} onMerged={onChanged} />}
    </div>
  </section>
}

function ProposalForm({ slug, article, onCreated }: { slug: string; article?: ApiArticle; onCreated: () => void }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [topic, setTopic] = useState('')
  const [tags, setTags] = useState('')
  const [references, setReferences] = useState('')
  const [content, setContent] = useState('')
  const [rationale, setRationale] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const reset = () => {
    setTitle('')
    setSummary('')
    setTopic(article?.topic || '')
    setTags('')
    setReferences('')
    setContent('')
    setRationale('')
  }

  const submit = async () => {
    if (pending) return
    setPending(true)
    setError('')
    setNotice('')
    try {
      await postJson(`/api/content/me/articles/${encodeURIComponent(slug)}/proposals`, {
        title,
        summary,
        topic,
        tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
        referenceUrls: references.split('\n').map((reference) => reference.trim()).filter(Boolean),
        content,
        rationale,
      })
      reset()
      setOpen(false)
      setNotice('Proposal submitted for community review.')
      onCreated()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'The proposal could not be submitted.')
    } finally {
      setPending(false)
    }
  }

  if (!open) {
    return <button className="button button-dark" type="button" onClick={() => { reset(); setOpen(true); setTopic(article?.topic || ''); }}>Propose edits</button>
  }

  return <section className="proposal-form">
    <h2>Propose edits</h2>
    <p>Submit a complete revised version of the article. The community reviews it before the owner may merge it on-chain.</p>
    <label className="api-editor-field api-editor-field-wide">Title<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} placeholder="Proposed title" /></label>
    <label className="api-editor-field api-editor-field-wide">Summary<textarea value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={320} rows={2} placeholder="Proposed summary" /></label>
    <div className="api-editor-fields">
      <label className="api-editor-field">Topic<input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={120} placeholder="Topic" /></label>
      <label className="api-editor-field">Tags<input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="Comma separated" /></label>
    </div>
    <label className="api-editor-field api-editor-field-wide">References <span className="api-editor-field-hint">One URL or DOI/ISBN per line</span><textarea value={references} onChange={(event) => setReferences(event.target.value)} rows={3} placeholder="https://example.com/source" /></label>
    <label className="api-editor-field api-editor-field-wide">Proposed content<textarea className="api-editor-markdown" value={content} onChange={(event) => setContent(event.target.value)} rows={12} placeholder="Full revised article in Markdown…" /></label>
    <label className="api-editor-field api-editor-field-wide">Rationale <span className="api-editor-field-hint">Why this change improves the article</span><textarea value={rationale} onChange={(event) => setRationale(event.target.value)} maxLength={2000} rows={2} /></label>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <div className="api-editor-actions">
      <button className="button button-outline" type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
      <button className="button button-dark" type="button" disabled={pending || !title.trim() || !summary.trim() || !topic.trim() || !content.trim()} onClick={() => void submit()}>{pending ? 'Submitting…' : 'Submit proposal'}</button>
    </div>
  </section>
}

export function ArticleProposalsPage({ slug }: { slug: string }) {
  const encoded = encodeURIComponent(slug)
  const proposals = useSWR<ApiArticleProposals>(`/api/content/articles/${encoded}/proposals`, fetchJson<ApiArticleProposals>)
  const article = useSWR<{ article: ApiArticle }>(`/api/content/articles/${encoded}`, fetchJson<{ article: ApiArticle }>)
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const mine = useSWR<{ items: ApiEditProposal[] }>(currentUser.data ? '/api/content/me/proposals' : null, fetchJson<{ items: ApiEditProposal[] }>)
  const inbox = useSWR<{ items: ApiEditProposal[] }>(currentUser.data ? '/api/content/me/proposal-reviews' : null, fetchJson<{ items: ApiEditProposal[] }>)
  const [notice, setNotice] = useState('')

  const refresh = () => { void proposals.mutate(); void mine.mutate(); void inbox.mutate() }
  const myIds = useMemo(() => new Set((mine.data?.items || []).map((item) => item.id)), [mine.data])
  const inboxIds = useMemo(() => new Set((inbox.data?.items || []).map((item) => item.id)), [inbox.data])

  if (proposals.isLoading) return <p className="page-loading" role="status">Loading proposals…</p>
  if (proposals.error) return <section className="api-mode-notice" role="alert"><span className="eyebrow">PROPOSALS</span><h2>Proposals could not be loaded</h2><p>{proposals.error.message}</p><button className="button button-outline" onClick={() => void proposals.mutate()}>Try again</button></section>

  const data = proposals.data
  return <article className="article-reader">
    <div className="breadcrumbs"><a href={`/articles/${encoded}`}>Article</a><span>/</span><span>Proposals</span></div>
    <span className="article-topic-pill">Community editing</span>
    <h1>Edit proposals for {data?.articleSlug || slug}</h1>
    <p className="article-deck">Community members propose complete revisions. Reviews decide whether a proposal is approved; the article owner then merges it on-chain with full attribution.</p>
    {data && data.summary.total > 0 && <div className="review-summary" role="status">
      <span><b>{data.summary.open}</b> open</span>
      <span><b>{data.summary.approved}</b> approved</span>
      <span><b>{data.summary.rejected}</b> rejected</span>
      <span><b>{data.summary.merged}</b> merged</span>
      <span><b>{data.summary.stale + data.summary.withdrawn}</b> closed</span>
    </div>}
    {notice && <p className="api-mode-notice" role="status">{notice}</p>}
    {currentUser.data
      ? <ProposalForm slug={slug} article={article.data?.article} onCreated={() => { setNotice('Proposal submitted.'); refresh() }} />
      : <p className="review-empty">Connect your wallet and sign in to propose edits or review proposals.</p>}
    {data?.items.length
      ? <div className="review-requests">{data.items.map((proposal) => <ProposalCard key={proposal.id} proposal={proposal} reviewable={inboxIds.has(proposal.id)} mine={myIds.has(proposal.id)} onChanged={refresh} />)}</div>
      : <div className="empty-state"><h3>No proposals yet</h3><p>Be the first to propose an improvement to this article.</p></div>}
    <a className="button button-outline" href={`/articles/${encoded}`}>Back to article</a>
  </article>
}
