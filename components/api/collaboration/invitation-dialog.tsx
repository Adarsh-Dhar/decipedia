'use client'

import { useState } from 'react'
import { collaborationRequest } from './collaboration-workspace'

export function InvitationDialog({ workspaceId, open, onToggle, onInvited }: {
  workspaceId: string
  open: boolean
  onToggle: () => void
  onInvited: () => void
}) {
  const [username, setUsername] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')

  if (!open) {
    return <button className="button button-outline" onClick={onToggle}>Invite collaborator</button>
  }

  const invite = async () => {
    if (pending || !username.trim()) return
    setPending(true)
    setError('')
    setSent('')
    try {
      await collaborationRequest(`/api/content/me/collaborations/${encodeURIComponent(workspaceId)}/invitations`, {
        method: 'POST',
        body: JSON.stringify({ username: username.trim() }),
      })
      setSent(`Invitation sent to @${username.trim()}.`)
      setUsername('')
      onInvited()
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : 'The invitation could not be sent.')
    } finally {
      setPending(false)
    }
  }

  return <section className="dashboard-card">
    <span className="eyebrow">INVITE COLLABORATOR</span>
    <div className="explore-controls">
      <label className="select-wrap field-grow"><span className="sr-only">Contributor username</span><input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Contributor username" maxLength={80} /></label>
      <button className="button button-dark" disabled={pending || !username.trim()} onClick={() => void invite()}>{pending ? 'Inviting…' : 'Send invitation'}</button>
      <button className="button button-quiet" onClick={onToggle}>Cancel</button>
    </div>
    {sent && <p className="proposal-meta">{sent}</p>}
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
  </section>
}
