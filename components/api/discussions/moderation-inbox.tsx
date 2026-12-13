'use client'

import { useState } from 'react'
import useSWR from 'swr'
import type { ApiModerationReport } from '@/lib/api-schemas'
import { fetchJson } from '../reviews/review-inbox'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'

const STATUSES = ['open', 'resolved', 'dismissed', 'all'] as const

async function postJson(url: string, body: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null
  if (!response.ok) throw new Error(payload?.error?.message || `The request failed (${response.status}).`)
  return payload
}

export function ModerationInbox() {
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const [status, setStatus] = useState<string>('open')
  const reports = useSWR<{ items: ApiModerationReport[] }>(
    currentUser.data ? `/api/content/me/moderation/reports?status=${encodeURIComponent(status)}&limit=100` : null,
    fetchJson<{ items: ApiModerationReport[] }>,
  )
  const [pending, setPending] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  if (!walletSession.authenticated) {
    return <p className="review-empty">Connect your wallet and sign in to moderate discussions.</p>
  }
  if (currentUser.isLoading || reports.isLoading) return <p className="page-loading" role="status">Loading the report inbox…</p>
  if (reports.error) return <p className="api-mode-notice" role="alert">{reports.error.message}</p>

  const items = reports.data?.items || []

  const act = async (key: string, url: string, body: unknown) => {
    if (pending) return
    setPending(key)
    setMessage('')
    try {
      await postJson(url, body)
      await reports.mutate()
      setMessage('Done.')
    } catch (actionError) {
      setMessage(actionError instanceof Error ? actionError.message : 'The action could not be completed.')
    } finally {
      setPending(null)
    }
  }

  return <div className="settings-panel">
    <h2>Discussion moderation</h2>
    <p>Review reported comments, hide or restore discussions, and resolve or dismiss reports.</p>
    <div className="explore-controls">
      <label className="select-wrap select-sort"><span className="sr-only">Report status</span>
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          {STATUSES.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
        </select>
      </label>
    </div>
    {message && <p className="settings-feedback" role="status">{message}</p>}
    {!items.length && <p className="review-empty">No {status === 'all' ? '' : status} reports.</p>}
    {items.map((report) => <section className="review-inbox-item" key={report.id}>
      <h3><a href={`/articles/${encodeURIComponent(report.articleSlug)}/discussion`}>{report.articleSlug}</a></h3>
      <p><b>Reason:</b> {report.reason}{report.reporter ? ` · reported by @${report.reporter.username}` : ''}</p>
      {report.details && <p><b>Details:</b> {report.details}</p>}
      <blockquote>{report.discussionBody}</blockquote>
      <p className="review-empty">Discussion status: {report.discussionStatus} · Report status: {report.status}
        {report.resolvedBy ? ` · decided by ${report.resolvedBy}` : ''}
        {report.resolutionNote ? ` — ${report.resolutionNote}` : ''}
      </p>
      <div className="review-actions">
        {report.status === 'open' && <>
          {report.discussionStatus === 'visible' && <button className="button button-outline" type="button" disabled={pending !== null}
            onClick={() => void act(`hide-${report.id}`, `/api/content/me/discussions/${encodeURIComponent(report.discussionId)}/moderation`, { action: 'hide', reportId: report.id })}>
            {pending === `hide-${report.id}` ? 'Hiding…' : 'Hide comment'}
          </button>}
          {report.discussionStatus === 'hidden' && <button className="button button-outline" type="button" disabled={pending !== null}
            onClick={() => void act(`restore-${report.id}`, `/api/content/me/discussions/${encodeURIComponent(report.discussionId)}/moderation`, { action: 'restore', reportId: report.id })}>
            {pending === `restore-${report.id}` ? 'Restoring…' : 'Restore comment'}
          </button>}
          <button className="button button-dark" type="button" disabled={pending !== null}
            onClick={() => void act(`resolve-${report.id}`, `/api/content/me/discussion-reports/${encodeURIComponent(report.id)}/resolve`, {})}>
            {pending === `resolve-${report.id}` ? 'Resolving…' : 'Resolve report'}
          </button>
          <button className="button button-outline" type="button" disabled={pending !== null}
            onClick={() => void act(`dismiss-${report.id}`, `/api/content/me/discussion-reports/${encodeURIComponent(report.id)}/dismiss`, {})}>
            {pending === `dismiss-${report.id}` ? 'Dismissing…' : 'Dismiss report'}
          </button>
        </>}
      </div>
    </section>)}
  </div>
}
