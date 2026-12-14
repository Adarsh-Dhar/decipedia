'use client'

import Link from 'next/link'
import { useState } from 'react'
import useSWR from 'swr'
import { ArrowRight, Scale } from 'lucide-react'
import { governanceApi, type GovernanceProposal } from '@/lib/roadmap-data'
import { connectWalletSession, signInWithWallet, useWalletSession } from '@/lib/wallet-session'

function dateLabel(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date)
}

function statusLabel(status: string) {
  return status === 'passed' ? 'Passed' : status === 'failed' ? 'Failed' : status === 'withdrawn' ? 'Withdrawn' : 'Open'
}

export function GovernancePage() {
  const [status, setStatus] = useState('')
  const { data, error, isLoading, mutate } = useSWR(`/api/content/governance/proposals?limit=50${status ? `&status=${status}` : ''}`, () => governanceApi.list(status || undefined), { revalidateOnFocus: false })
  const wallet = useWalletSession()
  const mine = useSWR(wallet.authenticated ? '/me/governance/proposals' : null, () => governanceApi.mine(), { revalidateOnFocus: false })
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [category, setCategory] = useState<'policy' | 'editorial-rule' | 'other'>('policy')
  const [closesAt, setClosesAt] = useState('')
  const [quorum, setQuorum] = useState('5')
  const [threshold, setThreshold] = useState('0.667')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const create = async () => {
    setBusy(true); setMessage('')
    try {
      await governanceApi.create({
        title, body, category,
        closesAt: new Date(closesAt).toISOString(),
        quorum: Number(quorum) || undefined,
        passThreshold: Number(threshold) || undefined,
      })
      setCreating(false); setTitle(''); setBody(''); setClosesAt('')
      await mine.mutate?.(); await mutate()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'The proposal could not be created.')
    } finally { setBusy(false) }
  }

  return <>
    <div className="page-heading-row"><div><span className="eyebrow">EDITORIAL GOVERNANCE</span><h1>Governance</h1><p>Community proposals for policies and editorial rules, decided by contributor vote.</p></div>
      {wallet.authenticated
        ? <button className="button button-dark" onClick={() => setCreating((value) => !value)}>New proposal</button>
        : <button className="button button-dark" onClick={() => void connectWalletSession().then(() => signInWithWallet()).catch(() => setMessage('Connect your wallet to propose or vote.'))}>Connect wallet</button>}
    </div>
    {creating && <section className="dashboard-card">
      <h3>Propose a governance change</h3>
      <div className="explore-controls" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200}/>
        <textarea placeholder="Proposal body — state the policy or rule change and rationale" value={body} onChange={(e) => setBody(e.target.value)} rows={6} maxLength={10000}/>
        <div className="explore-controls">
          <select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
            <option value="policy">Policy</option>
            <option value="editorial-rule">Editorial rule</option>
            <option value="other">Other</option>
          </select>
          <label>Closes <input type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)}/></label>
          <label>Quorum <input type="number" min={1} value={quorum} onChange={(e) => setQuorum(e.target.value)} style={{ width: 72 }}/></label>
          <label>Pass threshold <input type="number" min={0.5} max={1} step={0.001} value={threshold} onChange={(e) => setThreshold(e.target.value)} style={{ width: 90 }}/></label>
        </div>
        <button className="button button-dark" disabled={busy || !title.trim() || !body.trim() || !closesAt} onClick={() => void create()}>{busy ? 'Submitting…' : 'Submit proposal'}</button>
      </div>
    </section>}
    {message && <p className="api-mode-notice" role="alert">{message}</p>}

    {mine.data && mine.data.items.length > 0 && <section>
      <span className="eyebrow">YOUR PROPOSALS</span>
      <h2>Authored</h2>
      <div className="recent-list">{mine.data.items.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal} own/>)}</div>
    </section>}

    <div className="explore-controls" role="group" aria-label="Filter proposals">
      {['', 'open', 'passed', 'failed', 'withdrawn'].map((value) => <button key={value || 'all'} className={`button ${status === value ? 'button-dark' : 'button-outline'}`} onClick={() => setStatus(value)}>{value || 'All'}</button>)}
    </div>

    {isLoading && <p className="page-loading" role="status">Loading proposals…</p>}
    {error && <p className="api-mode-notice" role="alert">{error.message}</p>}
    {data && (data.items.length
      ? <div className="recent-list">{data.items.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal}/>)}</div>
      : <div className="empty-state"><Scale size={24}/><h3>No proposals</h3><p>{status ? 'No proposals match this filter.' : 'No governance proposals have been submitted yet.'}</p></div>)}
  </>
}

function ProposalRow({ proposal, own = false }: { proposal: GovernanceProposal; own?: boolean }) {
  const tally = proposal.tally
  return <div className="activity-row">
    <Link className="row-main" href={`/governance/${proposal.id}`}>
      <b>{proposal.title}</b>
      <span>{proposal.body.slice(0, 180)}{proposal.body.length > 180 ? '…' : ''}</span>
      <span className="row-topic">
        {statusLabel(proposal.status)} · {proposal.category} · closes {dateLabel(proposal.closesAt)}
        {tally ? ` · ${tally.for} for / ${tally.against} against / ${tally.abstain} abstain` : ''}
        {proposal.viewerVote ? ` · you voted ${proposal.viewerVote}` : ''}
      </span>
    </Link>
    <span className="row-topic">{proposal.author?.name || 'Community'}{own ? ' · yours' : ''}</span>
  </div>
}

export function GovernanceProposalPage({ id }: { id: string }) {
  const wallet = useWalletSession()
  // Signed-in viewers use the /me endpoint so the payload carries their vote.
  const authed = useSWR(wallet.authenticated ? `/me/governance/proposals/${id}` : null, () => governanceApi.getAuthed(id), { revalidateOnFocus: false })
  const pub = useSWR(wallet.authenticated ? null : `/api/content/governance/proposals/${id}`, () => governanceApi.get(id), { revalidateOnFocus: false })
  const { data, error, isLoading, mutate } = wallet.authenticated ? authed : pub
  const mine = useSWR(wallet.authenticated ? '/me/governance/proposals' : null, () => governanceApi.mine(), { revalidateOnFocus: false })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setMessage('')
    try { await fn(); await mutate(); await mine.mutate?.() }
    catch (err) { setMessage(err instanceof Error ? err.message : 'The action could not be completed.') }
    finally { setBusy(false) }
  }

  if (isLoading) return <p className="page-loading" role="status">Loading proposal…</p>
  if (error || !data) return <p className="api-mode-notice" role="alert">{error?.message || 'The proposal does not exist.'}</p>

  const proposal = data.proposal as GovernanceProposal
  const tally = proposal.tally
  const isOpen = proposal.status === 'open'
  const isAuthor = Boolean(mine.data?.items.some((item) => item.id === proposal.id))
  const canVote = isOpen && wallet.authenticated && !proposal.viewerVote

  return <>
    <div className="page-heading-row"><div>
      <span className="eyebrow">GOVERNANCE PROPOSAL · {statusLabel(proposal.status).toUpperCase()}</span>
      <h1>{proposal.title}</h1>
      <p className="row-topic">{proposal.author?.name || 'Community'} · {proposal.category} · opened {dateLabel(proposal.opensAt)} · closes {dateLabel(proposal.closesAt)}</p>
    </div>
      {isOpen && isAuthor && <button className="button button-outline" disabled={busy} onClick={() => void act(() => governanceApi.withdraw(proposal.id))}>Withdraw</button>}
      {isOpen && !isAuthor && <button className="button button-outline" disabled={busy} onClick={() => void act(() => governanceApi.close(proposal.id))}>Finalize results</button>}
    </div>
    {message && <p className="api-mode-notice" role="alert">{message}</p>}

    <section className="dashboard-card">
      <p style={{ whiteSpace: 'pre-wrap' }}>{proposal.body}</p>
      <p className="row-topic">Quorum: {proposal.quorum} votes · Pass threshold: {Math.round(proposal.passThreshold * 100)}% of decided votes</p>
    </section>

    {tally && <section className="dashboard-card">
      <span className="eyebrow">TALLY</span>
      <h3>{tally.for} for · {tally.against} against · {tally.abstain} abstain</h3>
      <p className="row-topic">
        {tally.total} total vote{tally.total === 1 ? '' : 's'} · quorum {tally.quorumMet ? 'met' : 'not met'} · {tally.decided} decided
        {proposal.status !== 'open' ? ` · ${statusLabel(proposal.status)}` : ''}
      </p>
    </section>}

    {isOpen && <section className="dashboard-card">
      <span className="eyebrow">VOTE</span>
      {proposal.viewerVote
        ? <p>You voted <b>{proposal.viewerVote}</b>. Votes are final.</p>
        : wallet.authenticated
          ? <div className="explore-controls">
              <button className="button button-dark" disabled={busy} onClick={() => void act(() => governanceApi.vote(proposal.id, 'for'))}>Vote for</button>
              <button className="button button-outline" disabled={busy} onClick={() => void act(() => governanceApi.vote(proposal.id, 'against'))}>Vote against</button>
              <button className="button button-outline" disabled={busy} onClick={() => void act(() => governanceApi.vote(proposal.id, 'abstain'))}>Abstain</button>
            </div>
          : <p>Connect your wallet to vote. <button className="button button-outline" onClick={() => void connectWalletSession().then(() => signInWithWallet()).catch(() => setMessage('Connect your wallet to vote.'))}>Connect wallet</button></p>}
    </section>}
    <Link className="text-link" href="/governance">All proposals<ArrowRight size={14}/></Link>
  </>
}
