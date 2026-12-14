'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import type { ApiCollaborationWorkspace } from '@/lib/api-schemas'
import { getCurrentUser } from '@/lib/account'
import { useWalletSession } from '@/lib/wallet-session'
import { fetchJson } from '../reviews/review-inbox'
import { dateLabel } from '../reviews/article-review-page'
import { CollaborationEditor } from './collaboration-editor'
import { CollaboratorList } from './collaborator-list'
import { InvitationDialog } from './invitation-dialog'
import { CollaborationHistory } from './collaboration-history'

export class CollaborationRequestError extends Error {
  constructor(message: string, readonly status: number, readonly details?: unknown) {
    super(message)
    this.name = 'CollaborationRequestError'
  }
}

export async function collaborationRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers || {}) },
    cache: 'no-store',
  })
  const body = await response.json().catch(() => null) as { error?: { message?: string; details?: unknown } } | null
  if (!response.ok) {
    throw new CollaborationRequestError(body?.error?.message || `The request failed (${response.status}).`, response.status, body?.error?.details)
  }
  return body as T
}

const STATUS_LABEL: Record<string, string> = { active: 'Active', submitted: 'Submitted for review', closed: 'Closed' }

function WorkspaceStatusBadge({ status }: { status: string }) {
  return <span className={`proposal-status proposal-status-${status === 'submitted' ? 'open' : status === 'closed' ? 'withdrawn' : 'approved'}`}>{STATUS_LABEL[status] || status}</span>
}

function CreateWorkspaceCard({ slug, onCreated }: { slug: string; onCreated: () => void }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const create = async () => {
    if (pending) return
    setPending(true)
    setError('')
    try {
      await collaborationRequest(`/api/content/me/articles/${encodeURIComponent(slug)}/collaborations`, { method: 'POST', body: '{}' })
      onCreated()
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'The workspace could not be created.')
    } finally {
      setPending(false)
    }
  }
  return <section className="dashboard-card">
    <span className="eyebrow">COLLABORATIVE EDITING</span>
    <h3>Work on this article together</h3>
    <p>Create a shared workspace seeded from the current published revision. Invite contributors, edit the same draft with versioned saves, then submit the result as an edit proposal for community review.</p>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <button className="button button-dark" disabled={pending} onClick={() => void create()}>{pending ? 'Creating…' : 'Start collaborative workspace'}</button>
  </section>
}

function ActiveWorkspace({ workspace, slug, walletAddress, onChanged }: { workspace: ApiCollaborationWorkspace; slug: string; walletAddress: string; onChanged: () => void }) {
  const [notice, setNotice] = useState('')
  const [conflictVersion, setConflictVersion] = useState<number | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [rationale, setRationale] = useState('')
  const [showInvite, setShowInvite] = useState(false)
  const editable = workspace.status === 'active'
  const myMembership = workspace.members.find((member) => member.contributor?.address?.toLowerCase() === walletAddress.toLowerCase())
  const isOwner = myMembership?.role === 'owner'
  const canEdit = editable && myMembership?.status === 'accepted'

  const acceptInvitation = async () => {
    setNotice('')
    try {
      await collaborationRequest(`/api/content/me/collaborations/${encodeURIComponent(workspace.id)}/join`, { method: 'POST', body: '{}' })
      onChanged()
    } catch (joinError) {
      setNotice(joinError instanceof Error ? joinError.message : 'The invitation could not be accepted.')
    }
  }

  const submit = async () => {
    if (submitting) return
    setSubmitting(true)
    setNotice('')
    try {
      await collaborationRequest(`/api/content/me/collaborations/${encodeURIComponent(workspace.id)}/submit`, {
        method: 'POST',
        body: JSON.stringify({ rationale: rationale || undefined }),
      })
      setRationale('')
      onChanged()
    } catch (submitError) {
      setNotice(submitError instanceof Error ? submitError.message : 'The workspace could not be submitted.')
    } finally {
      setSubmitting(false)
    }
  }

  const close = async () => {
    setNotice('')
    try {
      await collaborationRequest(`/api/content/me/collaborations/${encodeURIComponent(workspace.id)}/close`, { method: 'POST', body: '{}' })
      onChanged()
    } catch (closeError) {
      setNotice(closeError instanceof Error ? closeError.message : 'The workspace could not be closed.')
    }
  }

  return <>
    <section className="dashboard-card">
      <div className="section-heading">
        <div>
          <span className="eyebrow">COLLABORATIVE WORKSPACE</span>
          <h2>{workspace.title}</h2>
          <p>Article <Link href={`/articles/${slug}`}>{slug}</Link> · based on revision {workspace.baseRevisionNumber ?? 'unknown'} · version {workspace.version} · updated {workspace.updatedAt ? dateLabel(workspace.updatedAt) : 'recently'}</p>
        </div>
        <WorkspaceStatusBadge status={workspace.status} />
      </div>
      {myMembership?.status === 'invited' && <p className="api-mode-notice" role="status">You have been invited to collaborate on this workspace. <button className="button button-dark" onClick={() => void acceptInvitation()}>Accept invitation</button></p>}
      {conflictVersion !== null && <p className="api-mode-notice" role="alert">A newer version ({conflictVersion}) was saved by another contributor. The latest draft has been loaded below — review their changes before saving again.</p>}
      {notice && <p className="api-mode-notice" role="alert">{notice}</p>}
      {workspace.proposalId && <p className="proposal-meta">Submitted as an edit proposal. Track it on the <Link href={`/articles/${slug}/proposals`}>proposals page</Link>.</p>}
      <CollaboratorList workspace={workspace} walletAddress={walletAddress} isOwner={Boolean(isOwner)} onChanged={onChanged} />
      {isOwner && editable && <InvitationDialog workspaceId={workspace.id} open={showInvite} onToggle={() => setShowInvite((value) => !value)} onInvited={onChanged} />}
      {editable && <CollaborationEditor
        key={`${workspace.id}:${workspace.version}:${conflictVersion ?? 'clean'}`}
        workspace={workspace}
        canEdit={canEdit}
        onSaved={onChanged}
        onConflict={(version) => { setConflictVersion(version); onChanged() }}
      />}
      {!editable && <article className="article-body"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{workspace.content}</ReactMarkdown></article>}
      {editable && canEdit && <div className="explore-controls">
        <label className="select-wrap field-grow"><span className="sr-only">Submission rationale</span><input value={rationale} onChange={(event) => setRationale(event.target.value)} placeholder="Rationale for reviewers (optional)" maxLength={2000} /></label>
        <button className="button button-dark" disabled={submitting} onClick={() => void submit()}>{submitting ? 'Submitting…' : 'Submit as edit proposal'}</button>
        {isOwner && <button className="button button-outline" onClick={() => void close()}>Close workspace</button>}
      </div>}
    </section>
    <CollaborationHistory workspaceId={workspace.id} />
  </>
}

export function ArticleCollaborationPage({ slug }: { slug: string }) {
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const workspaces = useSWR<{ items: ApiCollaborationWorkspace[] }>(currentUser.data ? '/api/content/me/collaborations' : null, fetchJson<{ items: ApiCollaborationWorkspace[] }>)

  const workspace = useMemo(() => {
    const items = (workspaces.data?.items || []).filter((item) => item.articleSlug === slug)
    return items.find((item) => item.status === 'active') || items.find((item) => item.status === 'submitted') || items[0] || null
  }, [workspaces.data, slug])

  const refresh = () => { void workspaces.mutate() }

  if (!walletSession.authenticated || !walletSession.address) {
    return <section className="api-mode-notice" role="status"><span className="eyebrow">COLLABORATION</span><h2>Sign in to collaborate</h2><p>Connect your wallet and sign in to create or join a collaborative workspace for this article.</p></section>
  }
  if (currentUser.isLoading || workspaces.isLoading) return <p className="page-loading" role="status">Loading collaborative workspaces…</p>
  if (workspaces.error) return <p className="api-mode-notice" role="alert">{workspaces.error.message}</p>

  if (!workspace) {
    return <article className="article-reader">
      <div className="breadcrumbs"><Link href={`/articles/${slug}`}>Article</Link><span>/</span><span>Collaborate</span></div>
      <span className="article-topic-pill">Community editing</span>
      <h1>Collaborate on {slug}</h1>
      <p className="article-deck">Shared, versioned editing for this article. Every save is snapshotted; conflicting saves are rejected so no contributor&rsquo;s work is silently overwritten.</p>
      <CreateWorkspaceCard slug={slug} onCreated={refresh} />
    </article>
  }

  return <article className="article-reader">
    <div className="breadcrumbs"><Link href={`/articles/${slug}`}>Article</Link><span>/</span><span>Collaborate</span></div>
    <span className="article-topic-pill">Community editing</span>
    <h1>Collaborative workspace</h1>
    <p className="article-deck">Editing <Link href={`/articles/${slug}`}>{slug}</Link> together. Changes enter the standard proposal review flow when submitted.</p>
    <ActiveWorkspace key={workspace.id} workspace={workspace} slug={slug} walletAddress={walletSession.address} onChanged={refresh} />
  </article>
}
