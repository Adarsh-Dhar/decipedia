'use client'

import { useState } from 'react'
import type { ApiCollaborationWorkspace } from '@/lib/api-schemas'
import { collaborationRequest } from './collaboration-workspace'
import { dateLabel } from '../reviews/article-review-page'

const ROLE_LABEL: Record<string, string> = { owner: 'Owner', editor: 'Editor' }
const STATUS_LABEL: Record<string, string> = { invited: 'Invited', accepted: 'Active', removed: 'Removed' }

export function CollaboratorList({ workspace, walletAddress, isOwner, onChanged }: {
  workspace: ApiCollaborationWorkspace
  walletAddress: string
  isOwner: boolean
  onChanged: () => void
}) {
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const members = workspace.members.filter((member) => member.status !== 'removed')

  const remove = async (contributorId: string) => {
    if (pendingId) return
    setPendingId(contributorId)
    setError('')
    try {
      await collaborationRequest(`/api/content/me/collaborations/${encodeURIComponent(workspace.id)}/members/${encodeURIComponent(contributorId)}`, { method: 'DELETE' })
      onChanged()
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'The collaborator could not be removed.')
    } finally {
      setPendingId(null)
    }
  }

  return <section>
    <span className="eyebrow">COLLABORATORS</span>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    <ul className="proposal-review-list">
      {members.map((member) => {
        const isSelf = member.contributor?.address?.toLowerCase() === walletAddress.toLowerCase()
        return <li key={member.contributorId}>
          <div className="proposal-review-head">
            <b>{member.contributor ? `@${member.contributor.username}` : 'Contributor'}</b>
            <span>{ROLE_LABEL[member.role] || member.role} · {STATUS_LABEL[member.status] || member.status}{isSelf ? ' · you' : ''}</span>
            {member.joinedAt && <time>{dateLabel(member.joinedAt)}</time>}
          </div>
          {isOwner && member.role !== 'owner' && member.status === 'accepted' && (
            <button className="button button-quiet" disabled={pendingId === member.contributorId} onClick={() => void remove(member.contributorId)}>
              {pendingId === member.contributorId ? 'Removing…' : 'Remove'}
            </button>
          )}
        </li>
      })}
    </ul>
  </section>
}
