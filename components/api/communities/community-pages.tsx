'use client'

import Link from 'next/link'
import { useState } from 'react'
import useSWR from 'swr'
import { ArrowRight, Users } from 'lucide-react'
import { communityApi, type Community, type CommunityArticle, type CommunityDetail, type CommunityMember } from '@/lib/roadmap-data'
import { connectWalletSession, signInWithWallet, useWalletSession } from '@/lib/wallet-session'

function dateLabel(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

function CommunityCard({ community }: { community: Community }) {
  return <article className="article-card">
    <div className="article-card-top"><span className="topic-label">{community.topic?.name || 'Community'}</span><span className="row-topic">{community.memberCount} members</span></div>
    <h3><Link href={`/communities/${community.slug}`}>{community.name}</Link></h3>
    <p className="article-summary">{community.description || 'A subject community on Decipedia.'}</p>
    <span>{community.articleCount} curated article{community.articleCount === 1 ? '' : 's'}{community.createdBy ? ` · by ${community.createdBy.name}` : ''}</span>
  </article>
}

export function CommunitiesPage() {
  const { data, error, isLoading, mutate } = useSWR('/api/content/communities?limit=50', () => communityApi.list(), { revalidateOnFocus: false })
  const wallet = useWalletSession()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const create = async () => {
    setBusy(true); setMessage('')
    try {
      const result = await communityApi.create({ name, description: description || undefined, topic: topic || undefined })
      setCreating(false); setName(''); setDescription(''); setTopic('')
      await mutate()
      window.location.href = `/communities/${result.community.slug}`
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'The community could not be created.')
    } finally { setBusy(false) }
  }

  return <>
    <div className="page-heading-row"><div><span className="eyebrow">SUBJECT COMMUNITIES</span><h1>Communities</h1><p>Groups of contributors curating and reviewing articles around a shared subject.</p></div>
      {wallet.authenticated
        ? <button className="button button-dark" onClick={() => setCreating((value) => !value)}>New community</button>
        : <button className="button button-dark" onClick={() => void connectWalletSession().then(() => signInWithWallet()).catch(() => setMessage('Connect your wallet to create a community.'))}>Connect wallet</button>}
    </div>
    {creating && <section className="dashboard-card">
      <h3>Create a community</h3>
      <div className="explore-controls">
        <input placeholder="Community name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100}/>
        <input placeholder="Topic (optional)" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={120}/>
        <input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000}/>
        <button className="button button-dark" disabled={busy || !name.trim()} onClick={() => void create()}>{busy ? 'Creating…' : 'Create'}</button>
      </div>
    </section>}
    {message && <p className="api-mode-notice" role="alert">{message}</p>}
    {isLoading && <p className="page-loading" role="status">Loading communities…</p>}
    {error && <p className="api-mode-notice" role="alert">{error.message}</p>}
    {data && (data.items.length
      ? <div className="featured-grid">{data.items.map((community) => <CommunityCard key={community.id} community={community}/>)}</div>
      : <div className="empty-state"><Users size={24}/><h3>No communities yet</h3><p>Be the first to start a subject community.</p></div>)}
  </>
}

function CuratedArticleRow({ article, canReview, onFlag, onReview, busy }: {
  article: CommunityArticle
  canReview: boolean
  onFlag: () => void
  onReview: (note: string) => void
  busy: boolean
}) {
  const [note, setNote] = useState('')
  return <div className="activity-row">
    <Link className="row-main" href={`/articles/${article.articleSlug}`}>
      <b>{article.title}</b>
      <span>{article.summary}</span>
      <span className="row-topic">
        {article.review.status === 'requested' ? 'Review requested' : article.review.status === 'reviewed' ? `Reviewed ${dateLabel(article.review.reviewedAt)}` : 'Curated'}
        {article.review.note ? ` — ${article.review.note}` : ''}
      </span>
    </Link>
    <span className="explore-controls">
      {canReview && article.review.status !== 'requested' && <button className="button button-quiet" disabled={busy} onClick={onFlag}>Flag for review</button>}
      {canReview && article.review.status === 'requested' && <>
        <input placeholder="Review note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000}/>
        <button className="button button-outline" disabled={busy} onClick={() => onReview(note)}>Mark reviewed</button>
      </>}
    </span>
  </div>
}

export function CommunityDetailPage({ slug }: { slug: string }) {
  const wallet = useWalletSession()
  // Signed-in viewers use the /me endpoint so the community payload carries
  // their membership role; anonymous viewers use the public endpoint.
  const authed = useSWR(wallet.authenticated ? `/me/communities/${slug}` : null, () => communityApi.getAuthed(slug), { revalidateOnFocus: false })
  const pub = useSWR(wallet.authenticated ? null : `/api/content/communities/${slug}`, () => communityApi.get(slug), { revalidateOnFocus: false })
  const detail = wallet.authenticated ? authed : pub
  const articles = useSWR(`/api/content/communities/${slug}/articles`, () => communityApi.articles(slug), { revalidateOnFocus: false })
  const members = useSWR(`/api/content/communities/${slug}/members`, () => communityApi.members(slug), { revalidateOnFocus: false })
  const queue = useSWR(detail.data?.community.viewerRole ? `/me/communities/${slug}/review-queue` : null, () => communityApi.reviewQueue(slug), { revalidateOnFocus: false })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [newArticle, setNewArticle] = useState('')

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setMessage('')
    try { await fn(); await Promise.all([detail.mutate(), articles.mutate(), queue.mutate?.(), members.mutate()]) }
    catch (err) { setMessage(err instanceof Error ? err.message : 'The action could not be completed.') }
    finally { setBusy(false) }
  }

  if (detail.isLoading) return <p className="page-loading" role="status">Loading community…</p>
  if (detail.error || !detail.data) return <p className="api-mode-notice" role="alert">{detail.error?.message || 'The community does not exist.'}</p>

  const { community, stewards, featuredArticles } = detail.data as CommunityDetail
  const curated = (articles.data?.items || []) as CommunityArticle[]
  const memberList = (members.data?.items || []) as CommunityMember[]
  const isSteward = community.viewerRole === 'steward' || community.viewerRole === 'creator'
  const isMember = Boolean(community.viewerRole)
  const queueItems = (queue.data?.items || []) as CommunityArticle[]

  return <>
    <div className="page-heading-row"><div>
      <span className="eyebrow">SUBJECT COMMUNITY</span>
      <h1>{community.name}</h1>
      <p>{community.description || 'A subject community on Decipedia.'}</p>
      <p className="row-topic">{community.memberCount} members · {community.articleCount} curated articles{community.topic ? ` · ${community.topic.name}` : ''}{community.createdBy ? ` · created by ${community.createdBy.name}` : ''}</p>
    </div>
      {wallet.authenticated && (isMember
        ? community.viewerRole === 'creator'
          ? null
          : <button className="button button-outline" disabled={busy} onClick={() => void act(() => communityApi.leave(community.slug))}>Leave</button>
        : <button className="button button-dark" disabled={busy} onClick={() => void act(() => communityApi.join(community.slug))}>Join community</button>)}
    </div>
    {message && <p className="api-mode-notice" role="alert">{message}</p>}

    {isSteward && <section className="dashboard-card">
      <span className="eyebrow">STEWARDS</span>
      <h3>Curate an article</h3>
      <div className="explore-controls">
        <input placeholder="Article slug" value={newArticle} onChange={(e) => setNewArticle(e.target.value)}/>
        <button className="button button-dark" disabled={busy || !newArticle.trim()} onClick={() => void act(async () => { await communityApi.addArticle(community.slug, newArticle.trim()); setNewArticle('') })}>Add article</button>
      </div>
    </section>}

    {queueItems.length > 0 && <section className="dashboard-card">
      <span className="eyebrow">REVIEW QUEUE</span>
      <h3>{queueItems.length} article{queueItems.length === 1 ? '' : 's'} awaiting review</h3>
      {queueItems.map((article) => <CuratedArticleRow key={article.articleId} article={article} canReview={isSteward} busy={busy}
        onFlag={() => void act(() => communityApi.flagForReview(community.slug, article.articleSlug))}
        onReview={(note) => void act(() => communityApi.reviewArticle(community.slug, article.articleSlug, note || undefined))}/>)}
    </section>}

    <section>
      <span className="eyebrow">CURATED ARTICLES</span>
      <h2>Articles</h2>
      {curated.length
        ? <div className="recent-list">{curated.map((article) => <CuratedArticleRow key={article.articleId} article={article} canReview={isMember} busy={busy}
            onFlag={() => void act(() => communityApi.flagForReview(community.slug, article.articleSlug))}
            onReview={(note) => void act(() => communityApi.reviewArticle(community.slug, article.articleSlug, note || undefined))}/>)}</div>
        : <div className="empty-state"><h3>No curated articles yet</h3><p>Stewards add articles that belong to this community&apos;s subject.</p></div>}
    </section>

    {featuredArticles.length > 0 && <section>
      <span className="eyebrow">FEATURED</span>
      <h2>Featured</h2>
      <div className="featured-grid">{featuredArticles.map((article) => <article className="article-card" key={article.articleId}>
        <h3><Link href={`/articles/${article.articleSlug}`}>{article.title}</Link></h3>
        <p className="article-summary">{article.summary}</p>
      </article>)}</div>
    </section>}

    <section>
      <span className="eyebrow">MEMBERS</span>
      <h2>{memberList.length} member{memberList.length === 1 ? '' : 's'}</h2>
      <div className="recent-list">
        {stewards.map((member) => <div className="activity-row" key={member.contributorId}>
          <span className="row-main"><b>{member.contributor?.name || member.contributorId}</b><span className="row-topic">Steward{member.contributor?.username ? ` · @${member.contributor.username}` : ''}</span></span>
          {isSteward && member.contributorId !== community.createdById && <button className="button button-quiet" disabled={busy} onClick={() => void act(() => communityApi.setMemberRole(community.slug, member.contributorId, 'member'))}>Demote</button>}
        </div>)}
        {memberList.filter((m) => m.role === 'member').map((member) => <div className="activity-row" key={member.contributorId}>
          <Link className="row-main" href={member.contributor?.username ? `/contributors/${member.contributor.username}` : '#'}>
            <b>{member.contributor?.name || member.contributorId}</b>
            <span className="row-topic">Member{member.contributor?.username ? ` · @${member.contributor.username}` : ''} · joined {dateLabel(member.joinedAt)}</span>
          </Link>
          {isSteward && <span className="explore-controls">
            <button className="button button-quiet" disabled={busy} onClick={() => void act(() => communityApi.setMemberRole(community.slug, member.contributorId, 'steward'))}>Make steward</button>
            <button className="button button-quiet" disabled={busy} onClick={() => void act(() => communityApi.removeMember(community.slug, member.contributorId))}>Remove</button>
          </span>}
        </div>)}
      </div>
    </section>
    <Link className="text-link" href="/communities">All communities<ArrowRight size={14}/></Link>
  </>
}
