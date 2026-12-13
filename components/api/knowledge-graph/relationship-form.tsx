'use client'

import { useState } from 'react'
import type { ApiArticleRelation } from '@/lib/api-schemas'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'
import useSWR from 'swr'

const RELATION_TYPES = [
  { value: 'related', label: 'Related to' },
  { value: 'prerequisite', label: 'Prerequisite for' },
  { value: 'builds_on', label: 'Builds on' },
  { value: 'extends', label: 'Extends' },
  { value: 'contradicts', label: 'Contradicts' },
] as const

export function RelationshipForm({ slug, relations, onChanged }: {
  slug: string
  relations: ApiArticleRelation[]
  onChanged: () => void
}) {
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const [targetSlug, setTargetSlug] = useState('')
  const [relationType, setRelationType] = useState<string>('related')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  const propose = async () => {
    if (pending || !targetSlug.trim()) return
    setPending(true)
    setMessage('')
    try {
      const response = await fetch(`/api/content/me/articles/${encodeURIComponent(slug)}/relations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ targetSlug: targetSlug.trim(), relationType }),
      })
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'The relationship could not be proposed.')
      setTargetSlug('')
      setMessage('Relationship proposed. An author of either article can accept or reject it.')
      onChanged()
    } catch (proposeError) {
      setMessage(proposeError instanceof Error ? proposeError.message : 'The relationship could not be proposed.')
    } finally {
      setPending(false)
    }
  }

  const decide = async (relationId: string, status: 'accepted' | 'rejected') => {
    setPending(true)
    setMessage('')
    try {
      const response = await fetch(`/api/content/me/relations/${encodeURIComponent(relationId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ status }),
      })
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
      if (!response.ok) throw new Error(body?.error?.message || 'The decision could not be recorded.')
      onChanged()
    } catch (decideError) {
      setMessage(decideError instanceof Error ? decideError.message : 'The decision could not be recorded.')
    } finally {
      setPending(false)
    }
  }

  if (!currentUser.data) return null

  return <div className="relationship-form">
    <h3>Propose a relationship</h3>
    <div className="explore-controls">
      <label className="select-wrap field-grow"><span className="sr-only">Target article slug</span>
        <input value={targetSlug} onChange={(event) => setTargetSlug(event.target.value)} placeholder="Target article slug" />
      </label>
      <label className="select-wrap select-sort"><span className="sr-only">Relationship type</span>
        <select value={relationType} onChange={(event) => setRelationType(event.target.value)}>
          {RELATION_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <button className="button button-dark" type="button" disabled={pending || !targetSlug.trim()} onClick={() => void propose()}>Propose</button>
    </div>
    {message && <p className="api-mode-notice" role="status">{message}</p>}
    {relations.length > 0 && <ul className="relation-list">{relations.map((relation) => {
      const outgoing = relation.sourceSlug === slug
      const other = outgoing ? relation.targetSlug : relation.sourceSlug
      return <li key={relation.id} className="relation-item">
        <span>{RELATION_TYPES.find((item) => item.value === relation.relationType)?.label || relation.relationType} → <a href={`/articles/${other}`}>{other}</a></span>
        {relation.status === 'proposed' && <span className="review-actions">
          <button className="button button-quiet" type="button" disabled={pending} onClick={() => void decide(relation.id, 'accepted')}>Accept</button>
          <button className="button button-quiet" type="button" disabled={pending} onClick={() => void decide(relation.id, 'rejected')}>Reject</button>
        </span>}
      </li>
    })}</ul>}
  </div>
}
