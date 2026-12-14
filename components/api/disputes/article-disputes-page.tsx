'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import type { ApiArticleDisputes, ApiArticleRetraction, ApiClaimDispute } from '@/lib/api-schemas'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'
import { fetchJson } from '../reviews/review-inbox'
import { dateLabel } from '../reviews/article-review-page'

const DISPUTE_STATUS_LABEL: Record<string, string> = {
  open: 'Open', accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn',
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

function DisputeCard({ dispute, mine, onChanged }: { dispute: ApiClaimDispute; mine: boolean; onChanged: () => void }) {
  const [resolving, setResolving] = useState(false)
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const act = async (action: 'withdraw' | 'accepted' | 'rejected') => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      if (action === 'withdraw') {
        await postJson(`/api/content/me/disputes/${encodeURIComponent(dispute.id)}/withdraw`, {})
      } else {
        await postJson(`/api/content/me/disputes/${encodeURIComponent(dispute.id)}/resolve`, {
          status: action,
          resolutionNote: note || undefined,
        })
      }
      onChanged()
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'The action could not be completed.')
    } finally {
      setPending(false)
    }
  }

  return <section className="review-request-card dispute-card">
    <div className="proposal-card-head">
      <div>
        <h3>{dispute.claimText}</h3>
        <p className="proposal-meta">
          {dispute.reporter ? `@${dispute.reporter.username}` : 'Contributor'}
          {dispute.createdAt && <> · {dateLabel(dispute.createdAt)}</>}
          {dispute.revisionNumber != null && <> · revision {dispute.revisionNumber}</>}
        </p>
      </div>
      <span className={`proposal-status proposal-status-${dispute.status === 'open' ? 'open' : dispute.status === 'accepted' ? 'approved' : 'rejected'}`}>{DISPUTE_STATUS_LABEL[dispute.status] || dispute.status}</span>
    </div>
    <p><b>Reason:</b> {dispute.reason}</p>
    {dispute.evidenceUrls.length > 0 && <p><b>Evidence:</b> {dispute.evidenceUrls.map((url, index) => <span key={url}>{index > 0 && ', '}<a href={url} target="_blank" rel="noreferrer">{url}</a></span>)}</p>}
    {dispute.status !== 'open' && dispute.resolutionNote && <p><b>Resolution:</b> {dispute.resolutionNote}</p>}
    {dispute.status !== 'open' && dispute.resolvedBy && <p className="proposal-meta">Resolved by @{dispute.resolvedBy.username}{dispute.resolvedAt && <> · {dateLabel(dispute.resolvedAt)}</>}</p>}
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    {dispute.status === 'open' && (mine || resolving) && (
      <div className="proposal-actions">
        {mine && <button className="button button-outline" type="button" disabled={pending} onClick={() => void act('withdraw')}>{pending ? 'Working…' : 'Withdraw dispute'}</button>}
        <button className="button button-outline" type="button" onClick={() => setResolving((value) => !value)}>{resolving ? 'Cancel resolution' : 'Resolve as owner'}</button>
      </div>
    )}
    {resolving && dispute.status === 'open' && (
      <div className="review-submit-form">
        <label className="review-summary-field"><span className="sr-only">Resolution note</span>
          <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} rows={2} placeholder="Resolution note (visible publicly)…" />
        </label>
        <div className="proposal-actions">
          <button className="button button-dark" type="button" disabled={pending} onClick={() => void act('accepted')}>Accept dispute</button>
          <button className="button button-outline" type="button" disabled={pending} onClick={() => void act('rejected')}>Reject dispute</button>
        </div>
        <p className="proposal-meta">Only the article owner can resolve disputes.</p>
      </div>
    )}
  </section>
}

function RetractionCard({ retraction, onChanged }: { retraction: ApiArticleRetraction; onChanged: () => void }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const withdraw = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      await postJson(`/api/content/me/retractions/${encodeURIComponent(retraction.id)}/withdraw`, {})
      onChanged()
    } catch (withdrawError) {
      setError(withdrawError instanceof Error ? withdrawError.message : 'The retraction could not be withdrawn.')
    } finally {
      setPending(false)
    }
  }
  return <section className="review-request-card dispute-card">
    <div className="proposal-card-head">
      <div>
        <h3>{retraction.active ? 'Article retracted' : 'Retraction withdrawn'}</h3>
        <p className="proposal-meta">
          {retraction.retractedBy ? `@${retraction.retractedBy.username}` : 'Contributor'}
          {retraction.createdAt && <> · {dateLabel(retraction.createdAt)}</>}
          {retraction.revisionNumber != null && <> · revision {retraction.revisionNumber}</>}
        </p>
      </div>
      <span className={`proposal-status ${retraction.active ? 'proposal-status-rejected' : 'proposal-status-withdrawn'}`}>{retraction.active ? 'Retracted' : 'Lifted'}</span>
    </div>
    <p>{retraction.reason}</p>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    {retraction.active && <button className="button button-outline" type="button" disabled={pending} onClick={() => void withdraw()}>{pending ? 'Working…' : 'Lift retraction'}</button>}
  </section>
}

function DisputeForm({ slug, onCreated }: { slug: string; onCreated: () => void }) {
  const [open, setOpen] = useState(false)
  const [claimText, setClaimText] = useState('')
  const [reason, setReason] = useState('')
  const [evidence, setEvidence] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      await postJson(`/api/content/me/articles/${encodeURIComponent(slug)}/disputes`, {
        claimText,
        reason,
        evidenceUrls: evidence.split('\n').map((item) => item.trim()).filter(Boolean),
      })
      setClaimText('')
      setReason('')
      setEvidence('')
      setOpen(false)
      onCreated()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'The dispute could not be reported.')
    } finally {
      setPending(false)
    }
  }

  if (!open) return <button className="button button-outline" type="button" onClick={() => setOpen(true)}>Report a disputed claim</button>
  return <section className="proposal-form">
    <h2>Report a disputed claim</h2>
    <p>Flag a specific claim you believe is inaccurate or unsupported. The article owner reviews disputes; accepted disputes never delete content.</p>
    <label className="api-editor-field api-editor-field-wide">Claim <span className="api-editor-field-hint">Quote or describe the disputed claim</span><textarea value={claimText} onChange={(event) => setClaimText(event.target.value)} maxLength={1000} rows={2} /></label>
    <label className="api-editor-field api-editor-field-wide">Reason<textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} rows={3} placeholder="Why is this claim disputed?" /></label>
    <label className="api-editor-field api-editor-field-wide">Evidence <span className="api-editor-field-hint">One URL or DOI/ISBN per line</span><textarea value={evidence} onChange={(event) => setEvidence(event.target.value)} rows={2} placeholder="https://example.com/source" /></label>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <div className="api-editor-actions">
      <button className="button button-outline" type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
      <button className="button button-dark" type="button" disabled={pending || !claimText.trim() || !reason.trim()} onClick={() => void submit()}>{pending ? 'Submitting…' : 'Submit dispute'}</button>
    </div>
  </section>
}

function RetractionForm({ slug, onCreated }: { slug: string; onCreated: () => void }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      await postJson(`/api/content/me/articles/${encodeURIComponent(slug)}/retractions`, { reason })
      setReason('')
      setOpen(false)
      onCreated()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'The retraction could not be created.')
    } finally {
      setPending(false)
    }
  }

  if (!open) return <button className="button button-outline" type="button" onClick={() => setOpen(true)}>Retract article</button>
  return <section className="proposal-form">
    <h2>Retract article</h2>
    <p>Mark this article (or the current revision) as retracted. All revisions remain readable and verifiable — retraction only adds a public notice.</p>
    <label className="api-editor-field api-editor-field-wide">Reason<textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} rows={3} placeholder="Why is this content being retracted?" /></label>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <div className="api-editor-actions">
      <button className="button button-outline" type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
      <button className="button button-dark" type="button" disabled={pending || !reason.trim()} onClick={() => void submit()}>{pending ? 'Retracting…' : 'Confirm retraction'}</button>
    </div>
    <p className="proposal-meta">Only the article owner can retract or lift retractions.</p>
  </section>
}

export function ArticleDisputesPage({ slug }: { slug: string }) {
  const encoded = encodeURIComponent(slug)
  const disputes = useSWR<ApiArticleDisputes>(`/api/content/articles/${encoded}/disputes`, fetchJson<ApiArticleDisputes>)
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const mine = useSWR<{ items: ApiClaimDispute[] }>(currentUser.data ? '/api/content/me/disputes' : null, fetchJson<{ items: ApiClaimDispute[] }>)

  const refresh = () => { void disputes.mutate(); void mine.mutate() }
  const myIds = useMemo(() => new Set((mine.data?.items || []).map((item) => item.id)), [mine.data])

  if (disputes.isLoading) return <p className="page-loading" role="status">Loading disputes…</p>
  if (disputes.error) return <section className="api-mode-notice" role="alert"><span className="eyebrow">DISPUTES</span><h2>Disputes could not be loaded</h2><p>{disputes.error.message}</p><button className="button button-outline" onClick={() => void disputes.mutate()}>Try again</button></section>

  const data = disputes.data
  return <article className="article-reader">
    <div className="breadcrumbs"><a href={`/articles/${encoded}`}>Article</a><span>/</span><span>Disputes</span></div>
    <span className="article-topic-pill">Corrections &amp; retractions</span>
    <h1>Disputes for {data?.articleSlug || slug}</h1>
    <p className="article-deck">Community members can dispute specific claims. The article owner resolves disputes and may retract content — revisions are never deleted.</p>
    {currentUser.data
      ? <div className="review-actions"><DisputeForm slug={slug} onCreated={refresh} /><RetractionForm slug={slug} onCreated={refresh} /></div>
      : <p className="review-empty">Connect your wallet and sign in to report disputes.</p>}
    {data?.disputes.length
      ? <div className="review-requests">{data.disputes.map((dispute) => <DisputeCard key={dispute.id} dispute={dispute} mine={myIds.has(dispute.id)} onChanged={refresh} />)}</div>
      : <div className="empty-state"><h3>No disputes</h3><p>No claims on this article are currently disputed.</p></div>}
    {data?.retractions.length ? <>
      <h2>Retractions</h2>
      <div className="review-requests">{data.retractions.map((retraction) => <RetractionCard key={retraction.id} retraction={retraction} onChanged={refresh} />)}</div>
    </> : null}
    <a className="button button-outline" href={`/articles/${encoded}`}>Back to article</a>
  </article>
}
