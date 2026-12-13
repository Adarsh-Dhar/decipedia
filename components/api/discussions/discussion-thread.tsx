'use client'

import { useMemo, useState, type ReactNode } from 'react'
import useSWR from 'swr'
import type { ApiDiscussion } from '@/lib/api-schemas'
import { DiscussionComment } from './discussion-comment'
import { DiscussionComposer } from './discussion-composer'
import { fetchJson } from '../reviews/review-inbox'
import { useWalletSession } from '@/lib/wallet-session'
import { getCurrentUser } from '@/lib/account'

type DiscussionList = { items: ApiDiscussion[]; articleSlug: string }

export function DiscussionThread({ slug }: { slug: string }) {
  const discussions = useSWR<DiscussionList>(`/api/content/articles/${encodeURIComponent(slug)}/discussions`, fetchJson<DiscussionList>)
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)

  const items = useMemo(() => discussions.data?.items || [], [discussions.data])
  const childrenOf = useMemo(() => {
    const map = new Map<string, ApiDiscussion[]>()
    for (const item of items) {
      if (!item.parentId) continue
      const list = map.get(item.parentId) || []
      list.push(item)
      map.set(item.parentId, list)
    }
    return map
  }, [items])
  const roots = useMemo(() => items.filter((item) => !item.parentId || !items.some((other) => other.id === item.parentId)), [items])

  const refresh = () => void discussions.mutate()

  if (discussions.isLoading) return <p className="page-loading" role="status">Loading discussion…</p>
  if (discussions.error) return <p className="api-mode-notice" role="alert">{discussions.error.message}</p>

  const renderComment = (discussion: ApiDiscussion, depth: number): ReactNode => (
    <div key={discussion.id}>
      <DiscussionComment discussion={discussion} depth={depth} onReply={(id) => setReplyTo(replyTo === id ? null : id)} onChanged={refresh} />
      {replyTo === discussion.id && (
        <DiscussionComposer slug={slug} parentId={discussion.id} onPosted={() => { setReplyTo(null); refresh() }} onCancel={() => setReplyTo(null)} />
      )}
      {(childrenOf.get(discussion.id) || []).map((child) => renderComment(child, depth + 1))}
    </div>
  )

  return <section className="discussion-thread" aria-label="Article discussion">
    {currentUser.data
      ? <DiscussionComposer slug={slug} onPosted={refresh} />
      : <p className="review-empty">Connect your wallet and sign in to join the discussion.</p>}
    {items.length === 0
      ? <div className="empty-state"><h3>No comments yet</h3><p>Start the conversation about this article.</p></div>
      : <div className="discussion-list">{roots.map((root) => renderComment(root, 0))}</div>}
  </section>
}
