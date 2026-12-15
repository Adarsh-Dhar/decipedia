'use client'

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import useSWR from 'swr'
import { ArrowUpRight, ChevronDown, Search } from 'lucide-react'
import { VerificationBadge } from '@/components/verification-badge'
import { SaveArticleButton } from '@/components/save-article-button'
import { SaveOfflineButton } from '@/components/offline/SaveOfflineButton'
import { ApiArticleEditor } from '@/components/api/api-article-editor'
import { ArticleReviewPage } from '@/components/api/reviews/article-review-page'
import { ArticleDiscussionPage } from '@/components/api/discussions/article-discussion-page'
import { ArticleProposalsPage } from '@/components/api/proposals/article-proposals-page'
import { ArticleDisputesPage } from '@/components/api/disputes/article-disputes-page'
import { ArticleCollaborationPage } from '@/components/api/collaboration/collaboration-workspace'
import { ArticleForksPage } from '@/components/api/forks/article-forks-page'
import { AttributionCertificate } from '@/components/api/provenance/attribution-certificate'
import { ApiKeyDashboard } from '@/components/api/developer/api-key-dashboard'
import { ExportArticleDialog } from '@/components/api/developer/export-article-dialog'
import { ModerationInbox } from '@/components/api/discussions/moderation-inbox'
import { KnowledgeGraphPage, ArticleRelationsPanel } from '@/components/api/knowledge-graph/article-relations-panel'
import { CommunitiesPage, CommunityDetailPage } from '@/components/api/communities/community-pages'
import { LearningPathsPage, LearningPathDetailPage } from '@/components/api/learning-paths/learning-path-pages'
import { GovernancePage, GovernanceProposalPage } from '@/components/api/governance/governance-pages'
import { TransparencyIndexPage, ArticleTransparencyPage, ArticleClaimsPage, ArticleAnalyticsPage, ArticleArchivePage, ArticleTranslationsPage, ArticleLanguageSwitcher, EntitiesPage, EntityDetailPage, KnowledgeGapsPage, WatchlistPage, ArticleReadingPage, ArticleTransparencyBadge, ArticleFollowButton, ArticleAiPanel } from '@/components/api/trust/trust-pages'
import { ArticleSourcesPanel } from '@/components/api/sources/article-sources-panel'
import { NotificationSettings, ThemePreference } from '@/components/api/settings/notification-settings'
import { TopicIcon } from '@/components/topic-icon'
import { getCurrentUser } from '@/lib/account'
import { connectWalletSession, signInWithWallet, useWalletSession } from '@/lib/wallet-session'
import { bookmarkExportUrl, createBookmarkCollection, deleteBookmarkCollection, getBookmarkCollections, getSavedArticleSlugs, getSavedBookmarks, getTopicFollows, listUserDrafts, setTopicFollow, toggleSavedArticle, updateBookmarkCollection, updateSavedBookmark } from '@/lib/account-data'
import type { BookmarkCollection, SavedBookmark } from '@/lib/account-data'
import { diffLines } from '@/lib/line-diff'
import { referenceHref } from '@/lib/reference-links'
import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import type { ApiActivityEvent, ApiArticle, ApiArticleSummary, ApiContributor, ApiPage, ApiRevisionDetail, ApiSearchHit, ApiTopic } from '@/lib/api-schemas'
import { resolveApiContentRoute } from '@/lib/config/api-routes'

type ApiStatus = { configured: boolean; reachable?: boolean; healthy?: boolean; status?: 'ok' | 'degraded' | 'unconfigured' | 'unreachable'; version?: string }
type ApiProvenancePublication = { id: string; kind: string; status: string; failureReason: string | null; transactionHash: string | null; chainId: string | null; realmPath: string | null; explorerUrl: string | null; createdAt: string | null; updatedAt: string | null }
type ApiProvenanceRevision = {
  id: string; number: number
  author: { username: string; name: string; walletAddress: string | null } | null
  createdAt: string | null; summary: string
  provenance: 'onchain' | 'editorial' | string
  verificationStatus: string
  transactionHash: string | null
  contentHash: string | null
  recomputedContentHash: string
  contentHashValid: boolean | null
  previousContentHash: string | null
  chainLinkValid: boolean | null
  publication: ApiProvenancePublication | null
  reviews: Array<{ verdict: string; summary: string; createdAt: string | null; reviewer: { username: string; name: string } | null }>
}
type ApiContributorExpertise = {
  contributor: { username: string; name: string }
  reputation?: {
    eventScore: number
    eventCount: number
    byType: Array<{ eventType: string; count: number; points: number }>
    byTopic: Array<{ topicSlug: string | null; topic: string | null; events: number; points: number }>
  }
  events?: Array<{ id: string; eventType: string; points: number; topic?: { slug: string; name: string } | null; articleSlug?: string | null; createdAt?: string | null; invalidatedAt?: string | null }>
  items: Array<{ topic: string; topicSlug: string; articles: number; revisions: number; verifiedArticles: number; reviewsReceived: number }>
}
type ApiProvenance = { articleSlug: string; contentHashVersion: string; generatedAt: string; revisionCount: number; chain: { intact: boolean; firstBreakAtRevision: number | null }; revisions: ApiProvenanceRevision[] }
type Notification = { id: string; title: string; body: string; createdAt: string; readAt?: string | null; targetUrl?: string | null }
type ApiPayload = ApiPage<ApiArticleSummary> | ApiPage<ApiTopic> | ApiPage<ApiContributor> | ApiPage<ApiActivityEvent> | ApiArticle | { article?: ApiArticle; topic?: ApiTopic; relatedTopics?: ApiTopic[]; contributor?: ApiContributor; recentArticles?: ApiArticleSummary[]; query?: string; items?: ApiSearchHit[] } | { user?: { id: string; displayName?: string | null } } | { items?: Notification[] } | { revision?: ApiRevisionDetail } | { before: { id: string; number: number; author: string; createdAt: string; verificationStatus: string; snapshot: { content: string } }; after: { id: string; number: number; author: string; createdAt: string; verificationStatus: string; snapshot: { content: string } } }

class ApiUiError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'ApiUiError' }
}

async function fetchApiJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
    throw new ApiUiError(body?.error?.message || `The API request failed (${response.status}).`, response.status)
  }
  return response.json() as Promise<T>
}

function dateLabel(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

function queryUrl(path: string, values: Record<string, string | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (value) params.set(key, value)
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

function CursorPagination({ nextCursor }: { nextCursor?: string | null }) {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()
  const cursorHistory = (() => {
    try {
      const parsed: unknown = JSON.parse(searchParams.get('cursorHistory') || '[]')
      return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')
        ? parsed as string[]
        : []
    } catch {
      return []
    }
  })()
  const currentCursor = searchParams.get('cursor') || ''
  const navigate = (cursor: string | undefined, history: string[]) => {
    const params = new URLSearchParams(searchParams.toString())
    if (cursor) params.set('cursor', cursor)
    else params.delete('cursor')
    if (history.length) params.set('cursorHistory', JSON.stringify(history))
    else params.delete('cursorHistory')
    router.push(`${pathname}?${params.toString()}`)
  }
  if (!nextCursor && cursorHistory.length === 0) return null
  return <nav className="explore-controls" aria-label="Pagination"><button className="button button-outline" disabled={!cursorHistory.length} onClick={() => { const previous = [...cursorHistory]; const cursor = previous.pop() || undefined; navigate(cursor, previous) }}>Previous</button>{nextCursor && <button className="button button-outline" onClick={() => navigate(nextCursor, [...cursorHistory, currentCursor])}>Next</button>}</nav>
}

function SavedCollectionsPanel({ collections, onChanged }: { collections: BookmarkCollection[]; onChanged: () => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [shared, setShared] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const run = async (key: string, action: () => Promise<void>, done?: string) => {
    setPending(key); setError(''); setNotice('')
    try { await action(); if (done) setNotice(done); onChanged() }
    catch (actionError) { setError(actionError instanceof Error ? actionError.message : 'The collection could not be updated.') }
    finally { setPending(null) }
  }

  const shareUrl = (token: string) => `${window.location.origin}/shared/bookmark-collections/${token}`

  return <section className="dashboard-card" aria-label="Bookmark collections">
    <span className="eyebrow">COLLECTIONS</span>
    <h3>Organize your reading list</h3>
    {collections.length > 0 && <ul className="recent-list">{collections.map((collection) => <li className="article-row" key={collection.id}>
      <span className="row-main"><b>{collection.name}</b><span>{collection.description || `${collection.articleCount} ${collection.articleCount === 1 ? 'article' : 'articles'}`}{collection.shared ? ' · shared' : ''}</span></span>
      <span className="row-topic">
        {collection.shared && collection.shareToken && <button className="button button-outline" disabled={pending === collection.id} onClick={() => void navigator.clipboard?.writeText(shareUrl(collection.shareToken!)).then(() => setNotice(`Share link for "${collection.name}" copied.`))}>Copy link</button>}
        <button className="button button-outline" disabled={pending === collection.id} onClick={() => void run(collection.id, async () => { await updateBookmarkCollection(collection.id, { shared: !collection.shared }) }, collection.shared ? `"${collection.name}" is no longer shared.` : `"${collection.name}" is now shareable — use Copy link.`)}>{collection.shared ? 'Unshare' : 'Share'}</button>
        <button className="button button-outline" disabled={pending === collection.id} onClick={() => { if (window.confirm(`Delete collection "${collection.name}"? Saved articles are kept and become unfiled.`)) void run(collection.id, () => deleteBookmarkCollection(collection.id), `"${collection.name}" deleted.`) }}>Delete</button>
      </span>
    </li>)}</ul>}
    <form className="explore-controls" onSubmit={(event) => { event.preventDefault(); const trimmed = name.trim(); if (!trimmed) return; void run('create', async () => { await createBookmarkCollection({ name: trimmed, description: description.trim() || undefined, shared }); setName(''); setDescription(''); setShared(false) }, `Collection "${trimmed}" created.`) }}>
      <label className="select-wrap filter-field"><span className="sr-only">New collection name</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="New collection name" maxLength={80}/></label>
      <label className="select-wrap filter-field"><span className="sr-only">New collection description</span><input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Description (optional)" maxLength={500}/></label>
      <label className="select-wrap"><input type="checkbox" checked={shared} onChange={(event) => setShared(event.target.checked)}/> Shareable link</label>
      <button className="button button-dark" type="submit" disabled={pending === 'create' || !name.trim()}>{pending === 'create' ? 'Creating…' : 'Create collection'}</button>
    </form>
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    {notice && <p className="api-mode-notice" role="status">{notice}</p>}
  </section>
}

function ArticleCards({ items }: { items: ApiArticleSummary[] }) {
  if (!items.length) return <div className="empty-state"><h3>No articles yet</h3><p>The API returned no published articles for this view.</p></div>
  return <div className="featured-grid">{items.map((article) => <article className="article-card" key={article.id}>
    <div className="article-card-top"><Link className="topic-label" href={`/topics/${article.topicSlug || article.topic.toLowerCase().replaceAll(' ', '-')}`}>{article.topic}</Link><span className="article-card-actions"><VerificationBadge status={article.verificationStatus} />{article.language && article.language !== 'en' && <span className="topic-label" title={`Language: ${article.language}`}>{article.language.toUpperCase()}</span>}<SaveArticleButton slug={article.slug} /></span></div>
    <h3><Link href={`/articles/${article.slug}`}>{article.title}</Link></h3><p className="article-summary">{article.summary}</p>
    <div className="article-card-bottom"><span className="author-mini"><span>{article.author}</span><span className="meta-dot">·</span><span>{dateLabel(article.updatedAt)}</span></span><span className="read-time">{article.readingTime} min</span></div>
  </article>)}</div>
}

function TopicGrid({ items }: { items: ApiTopic[] }) {
  if (!items.length) return <div className="empty-state"><h3>No topics found</h3><p>There are no topics available from the content API.</p></div>
  return <div className="topic-grid topic-directory">{items.map((topic, index) => <Link href={`/topics/${topic.slug}`} className="topic-tile topic-tile-large" key={topic.slug}>
    <TopicIcon slug={topic.slug} index={index} /><span className="topic-title">{topic.name}</span><span className="topic-count">{topic.articleCount} {topic.articleCount === 1 ? 'article' : 'articles'}</span><span className="topic-description">{topic.description}</span><ArrowUpRight size={14} className="topic-arrow"/>
  </Link>)}</div>
}

function ContributorList({ items }: { items: ApiContributor[] }) {
  if (!items.length) return <div className="empty-state"><h3>No contributors found</h3><p>The API returned no public contributors.</p></div>
  return <div className="contributors-grid">{items.map((person) => <Link className="contributor-card" href={`/contributors/${person.username}`} key={person.username}>
    <span className="avatar avatar-sage" aria-hidden="true">{person.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2)}</span><span className="eyebrow">@{person.username}</span><h3>{person.name}</h3><p>{person.bio || 'Public contributor'}</p><div className="contribution-counts"><span><b>{person.articles}</b> {person.articles === 1 ? 'article' : 'articles'}</span><span><b>{person.revisions}</b> {person.revisions === 1 ? 'revision' : 'revisions'}</span></div>
  </Link>)}</div>
}

function ContributorLeaderboard({ items }: { items: ApiContributor[] }) {
  if (!items.length) return <div className="empty-state"><h3>No contributors yet</h3><p>The API returned no public contributors.</p></div>
  return <div className="recent-list">{items.map((person, index) => <Link className="article-row" href={`/contributors/${person.username}`} key={person.username}>
    <span className="row-icon">{index + 1}</span><span className="row-main"><b>{person.name}</b><span>@{person.username}{person.bio ? ` · ${person.bio}` : ''}</span></span><span className="row-topic">{person.reputation ? `${person.reputation.verifiedArticles} verified · reputation ${person.reputation.score}` : `${person.articles + person.revisions} contributions`}</span><span className="row-date">{person.reputation ? `${person.reputation.approvalsGiven} approvals given · ${person.reputation.reviewsReceived} reviews received` : `${person.articles} articles · ${person.revisions} revisions`}</span><ArrowUpRight className="row-arrow" size={15} />
  </Link>)}</div>
}

function ActivityList({ items }: { items: ApiActivityEvent[] }) {
  if (!items.length) return <div className="empty-state"><h3>No recent activity</h3><p>Community updates will appear here when indexed by the API.</p></div>
  return <div className="recent-list">{items.map((item) => <div className="article-row" key={item.id}>
    <Link className="article-row-link" href={`/articles/${item.articleSlug}`}><span className="row-icon">{item.type === 'article-created' ? '＋' : '↻'}</span><span className="row-main"><b>{item.summary}</b><span>{item.actor} · {dateLabel(item.createdAt)}</span></span><VerificationBadge status={item.verificationStatus} /><ArrowUpRight className="row-arrow" size={15} /></Link><SaveArticleButton slug={item.articleSlug} />
  </div>)}</div>
}

function PageHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div className="page-intro"><div className="page-heading"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div></div>
}

function RequestState({ loading, error, onRetry }: { loading: boolean; error?: Error; onRetry: () => void }) {
  if (loading) return <p className="page-loading" role="status">Loading verified content…</p>
  if (!error) return null
  return <section className="api-mode-notice" role="alert"><span className="eyebrow">CONTENT API</span><h2>Content could not be loaded</h2><p>{error.message}</p><button className="button button-outline" onClick={onRetry}>Try again</button></section>
}

function SearchForm({ initialQuery, action, hidden }: { initialQuery: string; action: string; hidden?: Record<string, string> }) {
  const [value, setValue] = useState(initialQuery)
  return <form action={action} className="explore-search">{hidden && Object.entries(hidden).map(([name, val]) => <input key={name} type="hidden" name={name} value={val} />)}<label className="sr-only" htmlFor="api-search-query">Search articles, topics, and contributors</label><input id="api-search-query" name="q" placeholder="Search the commons…" value={value} onChange={(event) => setValue(event.target.value)} /><button className="button button-outline" type="submit">Search</button></form>
}

function CompareRevisionForm({ historySlug, revisions, initialFrom, initialTo }: { historySlug: string; revisions: Array<{ id: string; number: number; author: string }>; initialFrom: string; initialTo: string }) {
  const [compareFrom, setCompareFrom] = useState(initialFrom)
  const [compareTo, setCompareTo] = useState(initialTo)
  const effectiveFrom = compareFrom || revisions.at(-1)?.id || ''
  const effectiveTo = compareTo || revisions[0]?.id || ''
  return <form className="explore-controls" action={`/articles/${encodeURIComponent(historySlug)}/history/compare`}>
    <label className="select-wrap field-grow"><span className="sr-only">Older revision</span><select name="fromRevisionId" value={effectiveFrom} onChange={(event) => setCompareFrom(event.target.value)}>{revisions.map((revision) => <option key={revision.id} value={revision.id}>Revision {revision.number} · {revision.author}</option>)}</select><ChevronDown size={14}/></label>
    <label className="select-wrap field-grow"><span className="sr-only">Newer revision</span><select name="toRevisionId" value={effectiveTo} onChange={(event) => setCompareTo(event.target.value)}>{revisions.map((revision) => <option key={revision.id} value={revision.id}>Revision {revision.number} · {revision.author}</option>)}</select><ChevronDown size={14}/></label>
    {effectiveFrom && effectiveTo && effectiveFrom === effectiveTo && <p role="alert">Choose two different revisions to compare.</p>}
    <button className="button button-dark" type="submit" disabled={revisions.length < 2 || !effectiveFrom || !effectiveTo || effectiveFrom === effectiveTo}>Compare changes</button>
  </form>
}

function SearchResults({ items }: { items: ApiSearchHit[] }) {
  if (!items.length) return <div className="empty-state"><h3>No matches found</h3><p>Try a different phrase or search category.</p></div>
  return <div className="recent-list">{items.map((hit) => {
    if (hit.type === 'article') return <div className="article-row" key={`article-${hit.article.id}`}><Link className="article-row-link" href={`/articles/${hit.article.slug}`}><span className="row-main"><b>{hit.article.title}</b><span>{hit.article.summary}</span></span><span className="row-topic">Article</span></Link><SaveArticleButton slug={hit.article.slug} /></div>
    if (hit.type === 'topic') return <Link className="article-row" href={`/topics/${hit.topic.slug}`} key={`topic-${hit.topic.slug}`}><span className="row-main"><b>{hit.topic.name}</b><span>{hit.topic.description}</span></span><span className="row-topic">Topic</span></Link>
    return <Link className="article-row" href={`/contributors/${hit.contributor.username}`} key={`contributor-${hit.contributor.username}`}><span className="row-main"><b>{hit.contributor.name}</b><span>{hit.contributor.bio || `@${hit.contributor.username}`}</span></span><span className="row-topic">Contributor</span></Link>
  })}</div>
}

export function ApiModeContent() {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [bookmarkError, setBookmarkError] = useState('')
  const [notificationError, setNotificationError] = useState('')
  const [notificationNotice, setNotificationNotice] = useState('')
  const [pendingNotificationId, setPendingNotificationId] = useState<string | null>(null)
  const [markingAll, setMarkingAll] = useState(false)
  const fromRevisionParam = searchParams.get('fromRevisionId') || ''
  const toRevisionParam = searchParams.get('toRevisionId') || ''
  const [pendingSavedRemoval, setPendingSavedRemoval] = useState<string | null>(null)
  const [savedError, setSavedError] = useState('')
  const query = searchParams.get('q')?.trim() || ''
  const topicFilter = searchParams.get('topic') || ''
  const { page, slug, historySlug, articleSlug } = resolveApiContentRoute(pathname)

  const status = useSWR<ApiStatus>('/api/content/status', fetchApiJson<ApiStatus>)
  const homeTopics = useSWR<ApiPage<ApiTopic>>(page === 'home' ? '/api/content/topics?limit=6' : null, fetchApiJson<ApiPage<ApiTopic>>)
  const homeContributors = useSWR<ApiPage<ApiContributor>>(page === 'home' ? '/api/content/contributors?sort=recent&limit=6' : null, fetchApiJson<ApiPage<ApiContributor>>)
  const walletSession = useWalletSession()
  const currentUser = useSWR(walletSession.authenticated ? ['api-mode-current-user', walletSession.address] : null, getCurrentUser)
  const connectWallet = async () => { try { await connectWalletSession() } catch { /* the wallet surfaces its own error */ } }
  const [signInError, setSignInError] = useState('')
  const signIn = async () => { setSignInError(''); try { if (!walletSession.address) await connectWalletSession(); await signInWithWallet() } catch (error) { setSignInError(error instanceof Error ? error.message : 'Sign-in failed. Try again.') } }
  const savedSlugs = useSWR<string[]>(page === 'saved' || page === 'dashboard' || page === 'article' ? (currentUser.data ? ['api-saved-slugs', currentUser.data.id] : null) : null, getSavedArticleSlugs)
  const userDrafts = useSWR(page === 'dashboard' || page === 'contributions' ? (currentUser.data ? ['api-user-drafts', currentUser.data.id] : null) : null, listUserDrafts)
  const dashboardNotifications = useSWR<ApiPage<Notification>>(page === 'dashboard' ? '/api/content/me/notifications?limit=5' : null, fetchApiJson<ApiPage<Notification>>)
  const savedBookmarks = useSWR<SavedBookmark[]>(page === 'saved' && currentUser.data ? ['api-saved-bookmarks', currentUser.data.id] : null, getSavedBookmarks)
  const bookmarkCollections = useSWR<BookmarkCollection[]>(page === 'saved' && currentUser.data ? ['api-bookmark-collections', currentUser.data.id] : null, getBookmarkCollections)
  const topicFollows = useSWR(page === 'topic' && currentUser.data ? ['api-topic-follows', currentUser.data.id] : null, getTopicFollows)
  const contributorExpertise = useSWR<ApiContributorExpertise>(page === 'contributor' && slug ? `/api/content/contributors/${encodeURIComponent(slug)}/expertise` : null, fetchApiJson<ApiContributorExpertise>)
  let primaryUrl: string | null = null
  let secondaryUrl: string | null = null
  if (page === 'home') primaryUrl = '/api/content/articles?limit=9'
  if (page === 'explore') primaryUrl = queryUrl('/api/content/articles', { q: query, topic: topicFilter, tag: searchParams.get('tag') || undefined, author: searchParams.get('author') || undefined, language: searchParams.get('language') || undefined, sort: searchParams.get('sort') || 'updated', cursor: searchParams.get('cursor') || undefined, limit: '30' })
  if (page === 'search' && query.length >= 2) primaryUrl = queryUrl('/api/content/search', { q: query, type: searchParams.get('type') || 'all', mode: searchParams.get('mode') || undefined, cursor: searchParams.get('cursor') || undefined, limit: '50' })
  if (page === 'topics') primaryUrl = queryUrl('/api/content/topics', { q: query, cursor: searchParams.get('cursor') || undefined, limit: '30' })
  if (page === 'topic') { primaryUrl = `/api/content/topics/${encodeURIComponent(slug)}`; secondaryUrl = queryUrl(`/api/content/topics/${encodeURIComponent(slug)}/articles`, { sort: searchParams.get('sort') || 'updated', cursor: searchParams.get('cursor') || undefined, limit: '30' }) }
  if (page === 'contributors') primaryUrl = queryUrl('/api/content/contributors', { q: query, sort: searchParams.get('sort') || 'recent', cursor: searchParams.get('cursor') || undefined, limit: '30' })
  if (page === 'leaderboard') primaryUrl = queryUrl('/api/content/contributors', { sort: searchParams.get('sort') || 'contributions', cursor: searchParams.get('cursor') || undefined, limit: '30' })
  if (page === 'contributor') { primaryUrl = `/api/content/contributors/${encodeURIComponent(slug)}`; secondaryUrl = `/api/content/contributors/${encodeURIComponent(slug)}/activity?limit=20` }
  if (page === 'activity') primaryUrl = queryUrl('/api/content/activity', { type: searchParams.get('type') || undefined, actor: searchParams.get('actor') || undefined, articleSlug: searchParams.get('articleSlug') || undefined, cursor: searchParams.get('cursor') || undefined, limit: '30' })
  if (page === 'article' && articleSlug) primaryUrl = `/api/content/articles/${encodeURIComponent(articleSlug)}`
  if (page === 'provenance' && articleSlug) primaryUrl = `/api/content/articles/${encodeURIComponent(articleSlug)}/provenance`
  if (page === 'history' && historySlug) primaryUrl = searchParams.get('revisionId')
    ? `/api/content/articles/${encodeURIComponent(historySlug)}/revisions/${encodeURIComponent(searchParams.get('revisionId') || '')}`
    : `/api/content/articles/${encodeURIComponent(historySlug)}/revisions?limit=50`
  const fromRevisionId = searchParams.get('fromRevisionId') || ''
  const toRevisionId = searchParams.get('toRevisionId') || ''
  const canCompare = Boolean(fromRevisionId && toRevisionId && fromRevisionId !== toRevisionId)
  if (page === 'history-compare' && historySlug) {
    primaryUrl = canCompare
      ? queryUrl(`/api/content/articles/${encodeURIComponent(historySlug)}/revisions/compare`, { fromRevisionId, toRevisionId })
      : null
    if (!canCompare) secondaryUrl = `/api/content/articles/${encodeURIComponent(historySlug)}/revisions?limit=50`
  }
  if (page === 'dashboard' || page === 'contributions') { primaryUrl = '/api/content/me'; secondaryUrl = '/api/content/me/contributions?limit=50' }
  if (page === 'notifications') primaryUrl = '/api/content/me/notifications?limit=50'

  const apiEnabled = status.data?.configured === true
  const primary = useSWR<ApiPayload>(apiEnabled ? primaryUrl : null, fetchApiJson<ApiPayload>)
  const secondary = useSWR<ApiPayload>(apiEnabled ? secondaryUrl : null, fetchApiJson<ApiPayload>)

  if (page === 'article-new') return <ApiArticleEditor key={`new:${searchParams.get('draft') || 'fresh'}`} />
  if (page === 'article-edit') return <ApiArticleEditor key={`edit:${slug}:${searchParams.get('draft') || 'article'}`} slug={slug} />
  if (page === 'reviews' && articleSlug) return <ArticleReviewPage slug={articleSlug} />
  if (page === 'discussion' && articleSlug) return <ArticleDiscussionPage slug={articleSlug} />
  if (page === 'proposals' && articleSlug) return <ArticleProposalsPage slug={articleSlug} />
  if (page === 'disputes' && articleSlug) return <ArticleDisputesPage slug={articleSlug} />
  if (page === 'collaborate' && articleSlug) return <ArticleCollaborationPage slug={articleSlug} />
  if (page === 'forks' && articleSlug) return <ArticleForksPage slug={articleSlug} />
  if (page === 'communities') return <><PageHeading eyebrow="SUBJECT COMMUNITIES" title="Communities" description="Groups of contributors curating and reviewing articles around a shared subject."/><CommunitiesPage /></>
  if (page === 'community' && slug) return <CommunityDetailPage slug={slug} />
  if (page === 'learning-paths') return <><PageHeading eyebrow="LEARNING PATHS" title="Learning paths" description="Ordered article sequences that guide readers from fundamentals to depth."/><LearningPathsPage /></>
  if (page === 'learning-path' && slug) return <LearningPathDetailPage slug={slug} />
  if (page === 'governance') return <><PageHeading eyebrow="EDITORIAL GOVERNANCE" title="Governance" description="Community proposals for policies and editorial rules, decided by contributor vote."/><GovernancePage /></>
  if (page === 'governance-proposal' && slug) return <GovernanceProposalPage id={slug} />
  if (page === 'knowledge-graph') return <KnowledgeGraphPage />
  if (page === 'moderation') return <><PageHeading eyebrow="COMMUNITY SAFETY" title="Moderation" description="Review reported comments and manage discussion visibility."/><ModerationInbox /></>
  if (page === 'settings-notifications') return <><PageHeading eyebrow="YOUR INBOX" title="Notification settings" description="Choose which updates Decipedia sends to your notification inbox."/><NotificationSettings /></>
  if (page === 'settings-preferences') return <><PageHeading eyebrow="YOUR EXPERIENCE" title="Preferences" description="Choose how you want to read and explore."/><ThemePreference /></>
  if (page === 'settings-developer') return <ApiKeyDashboard />
  if (page === 'transparency') return <TransparencyIndexPage />
  if (page === 'knowledge-gaps') return <KnowledgeGapsPage />
  if (page === 'entities') return <EntitiesPage />
  if (page === 'entity' && slug) return <EntityDetailPage slug={slug} />
  if (page === 'watchlist') return <WatchlistPage />
  if (page === 'article-claims' && articleSlug) return <ArticleClaimsPage slug={articleSlug} />
  if (page === 'article-transparency' && articleSlug) return <ArticleTransparencyPage slug={articleSlug} />
  if (page === 'article-analytics' && articleSlug) return <ArticleAnalyticsPage slug={articleSlug} />
  if (page === 'article-archive' && articleSlug) return <ArticleArchivePage slug={articleSlug} />
  if (page === 'article-translations' && articleSlug) return <ArticleTranslationsPage slug={articleSlug} />
  if (page === 'article-read' && articleSlug) return <ArticleReadingPage slug={articleSlug} />
  if (status.isLoading) return <p className="page-loading" role="status">Checking API configuration…</p>
  if (status.error) return <section className="api-mode-notice" role="alert"><span className="eyebrow">CONTENT API</span><h2>Backend is unreachable</h2><p>{status.error.message}</p><button className="button button-outline" onClick={() => void status.mutate()}>Retry health check</button></section>
  if (!status.data?.configured) return <section className="api-mode-notice" role="status"><span className="eyebrow">API MODE</span><h2>Backend URL not configured</h2><p>Set the server-only <code>BACKEND_API_URL</code> to the approved API base URL. This page will not fall back to demo fixtures.</p></section>
  if (page === 'unsupported') return <section className="api-mode-notice" role="status"><span className="eyebrow">API MODE</span><h2>This view is not backed by the content API</h2><p>This page remains available in its existing route implementation.</p></section>

  const data = primary.data
  const isPrivatePage = page === 'saved' || page === 'dashboard' || page === 'contributions'
  const isArticlePage = page === 'article'
  const accountError = (isPrivatePage || isArticlePage) ? currentUser.error || savedSlugs.error : null
  const loading = primary.isLoading || homeTopics.isLoading || homeContributors.isLoading || (secondaryUrl !== null && secondary.isLoading) || (isPrivatePage && (currentUser.isLoading || Boolean(currentUser.data && (userDrafts.isLoading || (page === 'saved' && (savedSlugs.isLoading || savedBookmarks.isLoading || bookmarkCollections.isLoading)) || (page === 'dashboard' && (savedSlugs.isLoading || dashboardNotifications.isLoading))))))
  const error = primary.error || secondary.error || homeTopics.error || homeContributors.error || dashboardNotifications.error || (isPrivatePage && (currentUser.error || userDrafts.error || (page === 'saved' && (savedSlugs.error || savedBookmarks.error || bookmarkCollections.error)) || (page === 'dashboard' && savedSlugs.error)))
  if (error) {
    const failed = error as Error & { status?: number }
    if (failed.status === 401) return <section className="api-mode-notice" role="status"><span className="eyebrow">WALLET REQUIRED</span><h2>Your account is not connected</h2><p>Connect your wallet and sign in to access private account data.</p>{signInError && <p role="alert" className="api-mode-notice">{signInError}</p>}<button className="button button-dark" onClick={() => void signIn()}>Connect wallet</button></section>
    return <RequestState loading={false} error={failed} onRetry={() => { void primary.mutate(); void secondary.mutate(); void homeTopics.mutate(); void homeContributors.mutate(); void savedSlugs.mutate(); void savedBookmarks.mutate(); void bookmarkCollections.mutate(); void currentUser.mutate(); void userDrafts.mutate(); void dashboardNotifications.mutate() }} />
  }
  if (loading) return <RequestState loading onRetry={() => undefined} />

  const patchBookmark = async (articleSlug: string, patch: { collectionId?: string | null; read?: boolean; progress?: number }) => {
    await updateSavedBookmark(articleSlug, patch)
    await savedBookmarks.mutate()
    await savedSlugs.mutate()
  }

  const removeSavedArticle = async (slug: string) => {
    if (pendingSavedRemoval) return
    setSavedError('')
    setPendingSavedRemoval(slug)
    try {
      await toggleSavedArticle(slug, true)
      await savedSlugs.mutate((items = []) => items.filter((item) => item !== slug))
      await savedBookmarks.mutate((items = []) => (items || []).filter((item) => item.articleSlug !== slug), { revalidate: false })
    } catch {
      setSavedError(`"${slug}" could not be removed from your saved articles. Please try again.`)
    } finally {
      setPendingSavedRemoval(null)
    }
  }

  if (page === 'saved') {
    if (!currentUser.data) return <section className="api-mode-notice" role="status"><span className="eyebrow">WALLET REQUIRED</span><h2>Your reading list is private</h2><p>Connect your wallet and sign in to see saved articles synced to your account.</p>{signInError && <p role="alert" className="api-mode-notice">{signInError}</p>}<button className="button button-dark" onClick={() => void signIn()}>Connect wallet</button></section>
    const bookmarks = savedBookmarks.data || []
    const collections = bookmarkCollections.data || []
    const collectionFilter = searchParams.get('collection') || 'all'
    const savedQuery = searchParams.get('q')?.toLowerCase() || ''
    const savedSort = searchParams.get('sort') || 'updated'
    const filtered = bookmarks.filter((item) => {
      if (collectionFilter === 'none' ? item.collectionId !== null : collectionFilter !== 'all' && item.collectionId !== collectionFilter) return false
      const haystack = `${item.article?.title || ''} ${item.article?.summary || ''} ${item.article?.topic || ''}`.toLowerCase()
      return haystack.includes(savedQuery)
    }).sort((a, b) => {
      if (savedSort === 'title') return (a.article?.title || a.articleSlug).localeCompare(b.article?.title || b.articleSlug)
      if (savedSort === 'progress') return (b.progress ?? -1) - (a.progress ?? -1)
      const aDate = a.article?.updatedAt || a.savedAt || ''
      const bDate = b.article?.updatedAt || b.savedAt || ''
      return new Date(bDate).getTime() - new Date(aDate).getTime()
    })
    const missingCount = filtered.filter((item) => !item.article).length
    const visibleBookmarks = filtered.filter((item) => item.article)
    const collectionHref = (value: string) => { const params = new URLSearchParams(searchParams.toString()); if (value === 'all') params.delete('collection'); else params.set('collection', value); return `/saved?${params.toString()}` }
    return <>
      <PageHeading eyebrow="YOUR READING LIST" title="Saved articles" description="Bookmarks, collections, and reading progress stored privately against your wallet address."/>
      <div className="explore-controls">
        <form action="/saved" className="explore-controls">
          <input type="hidden" name="collection" value={collectionFilter === 'all' ? '' : collectionFilter}/>
          <label className="select-wrap filter-field"><span className="sr-only">Search saved articles</span><input name="q" defaultValue={savedQuery} placeholder="Search titles, summaries, topics"/></label>
          <label className="select-wrap select-sort"><span className="sr-only">Sort saved articles</span><select name="sort" defaultValue={savedSort}><option value="updated">Recently updated</option><option value="title">Title</option><option value="progress">Reading progress</option></select><ChevronDown size={14}/></label>
          <button className="button button-dark" type="submit">Apply</button>
        </form>
        {(['json', 'md', 'html', 'pdf'] as const).map((format) => <a key={format} className="button button-outline" href={bookmarkExportUrl(format, collectionFilter !== 'all' && collectionFilter !== 'none' ? collectionFilter : undefined)} download={`saved-articles.${format}`}>Export {format.toUpperCase()}</a>)}
      </div>
      <div className="explore-controls" role="group" aria-label="Filter by collection">
        <Link className={`button ${collectionFilter === 'all' ? 'button-dark' : 'button-outline'}`} href={collectionHref('all')}>All ({bookmarks.length})</Link>
        <Link className={`button ${collectionFilter === 'none' ? 'button-dark' : 'button-outline'}`} href={collectionHref('none')}>Unfiled ({bookmarks.filter((item) => !item.collectionId).length})</Link>
        {collections.map((collection) => <Link key={collection.id} className={`button ${collectionFilter === collection.id ? 'button-dark' : 'button-outline'}`} href={collectionHref(collection.id)}>{collection.name} ({collection.articleCount})</Link>)}
      </div>
      <SavedCollectionsPanel collections={collections} onChanged={() => { void bookmarkCollections.mutate(); void savedBookmarks.mutate() }}/>
      {missingCount > 0 && <section className="api-mode-notice" role="status"><p>{missingCount} saved {missingCount === 1 ? 'article is' : 'articles are'} no longer available from the content API.</p></section>}
      {savedError && <p className="api-mode-notice" role="alert">{savedError}</p>}
      {visibleBookmarks.length ? <div className="featured-grid">{visibleBookmarks.map((item) => {
        const article = item.article!
        return <article className="article-card" key={item.articleSlug}>
          <div className="article-card-top"><Link className="topic-label" href={`/topics/${article.topicSlug || ''}`}>{article.topic}</Link><span className="row-topic">{item.readAt ? 'Read' : item.progress !== null ? `${item.progress}% read` : 'Unread'}{item.collectionName ? ` · ${item.collectionName}` : ''}</span></div>
          <h3><Link href={`/articles/${item.articleSlug}`}>{article.title}</Link></h3>
          <p className="article-summary">{article.summary}</p>
          <span>Updated {article.updatedAt ? dateLabel(article.updatedAt) : 'recently'}{item.savedAt ? ` · Saved ${dateLabel(item.savedAt)}` : ''}</span>
          <div className="explore-controls">
            <button className="button button-outline" disabled={pendingSavedRemoval !== null} onClick={() => void patchBookmark(item.articleSlug, item.readAt ? { read: false } : { read: true, progress: 100 })}>{item.readAt ? 'Mark unread' : 'Mark read'}</button>
            {collections.length > 0 && <label className="select-wrap select-sort"><span className="sr-only">Move to collection</span><select value={item.collectionId || ''} onChange={(event) => void patchBookmark(item.articleSlug, { collectionId: event.target.value || null }).catch(() => setSavedError('The bookmark could not be moved. Please try again.'))}><option value="">Unfiled</option>{collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}</select><ChevronDown size={14}/></label>}
            <button className="button button-outline" disabled={pendingSavedRemoval !== null} onClick={() => void removeSavedArticle(item.articleSlug)}>{pendingSavedRemoval === item.articleSlug ? 'Removing…' : 'Remove'}</button>
          </div>
        </article>
      })}</div> : <div className="empty-state"><h3>{bookmarks.length ? 'Nothing matches this view' : 'No saved articles yet'}</h3><p>{bookmarks.length ? 'Try a different search or collection.' : 'Bookmark an article to find it here later.'}</p><Link href="/explore">Explore articles</Link></div>}
    </>
  }
  if (page === 'history-compare') {
    const comparison = data as Extract<ApiPayload, { before: { id: string } }> | undefined
    if (!comparison?.before || !comparison.after) {
      const revisions = ((secondary.data as ApiPage<{ id: string; number: number; author: string }> | undefined)?.items || [])
        .slice()
        .sort((left, right) => right.number - left.number)
      return <><PageHeading eyebrow="REVISION COMPARISON" title="Choose two revisions" description="Select two different revision IDs from the article history to compare actual backend snapshots."/><CompareRevisionForm key={`${fromRevisionParam}:${toRevisionParam}`} historySlug={historySlug || ''} revisions={revisions} initialFrom={fromRevisionParam} initialTo={toRevisionParam}/><Link className="button button-outline" href={`/articles/${historySlug}/history`}>Open revision history</Link></>
    }
    const diff = diffLines(comparison.before.snapshot.content, comparison.after.snapshot.content)
    return <><PageHeading eyebrow="REVISION COMPARISON" title="Compare revisions" description={`Revision ${comparison.before.number} to revision ${comparison.after.number}`}/><p>{comparison.before.author} · {dateLabel(comparison.before.createdAt)} → {comparison.after.author} · {dateLabel(comparison.after.createdAt)}</p><pre className="article-body">{diff.map((line, index) => <span key={`${index}-${line.kind}`} className={line.kind === 'added' ? 'diff-added' : line.kind === 'removed' ? 'diff-removed' : ''}>{line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '− ' : '  '}{line.value}{'\n'}</span>)}</pre></>
  }
  if (page === 'home') {
    const articles = (data as ApiPage<ApiArticleSummary> | undefined)?.items || []
    return <><section className="hero"><div className="hero-copy"><div className="hero-eyebrow"><span className="eyebrow-line" />A KNOWLEDGE COMMONS FOR EVERYONE</div><h1>Knowledge belongs<br />to <em>everyone.</em></h1><p>Discover, create, and improve knowledge together. An open commons with transparent contributions and verifiable history.</p><SearchForm initialQuery="" action="/search"/><div className="hero-ctas"><Link className="button button-dark" href="/explore">Explore the commons</Link></div></div><div className="hero-art" aria-label="Abstract botanical illustration representing interconnected knowledge"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="orbit orbit-three"/><div className="art-sun"/><div className="art-stem stem-a"/><div className="art-stem stem-b"/><div className="art-leaf leaf-a"/><div className="art-leaf leaf-b"/><div className="art-leaf leaf-c"/><div className="art-leaf leaf-d"/><div className="art-node node-a"/><div className="art-node node-b"/><div className="art-node node-c"/><div className="art-caption">Live content from the API</div></div></section>{status.data?.status === 'degraded' && <section className="api-mode-notice" role="status"><span className="eyebrow">BACKEND DEGRADED</span><p>The content service is reachable, but reports degraded health{status.data.version ? ` (version ${status.data.version})` : ''}.</p></section>}<PageHeading eyebrow="INDEXED CONTENT" title="Recently updated" description="Published articles returned by the configured Decipedia API."/><ArticleCards items={articles}/><CursorPagination nextCursor={(data as ApiPage<ApiArticleSummary> | undefined)?.nextCursor}/><PageHeading eyebrow="FOLLOW YOUR CURIOSITY" title="Recently added topics" description="Public topic records returned by the content API."/><TopicGrid items={homeTopics.data?.items || []}/><PageHeading eyebrow="THE PEOPLE BEHIND THE PAGES" title="Recently joined contributors" description="Public contributor profiles from the content API."/><ContributorList items={homeContributors.data?.items || []}/></>
  }
  if (page === 'explore') return <><PageHeading eyebrow="THE KNOWLEDGE COMMONS" title="Explore" description="Search and filter published knowledge from the API."/><form action="/explore" className="explore-controls"><label className="explore-search"><Search size={17}/><input name="q" aria-label="Search published articles" defaultValue={query} placeholder="Search published articles"/></label><label className="select-wrap filter-field"><span className="sr-only">Filter by topic</span><input name="topic" defaultValue={topicFilter} placeholder="Topic"/></label><label className="select-wrap filter-field"><span className="sr-only">Filter by tag</span><input name="tag" defaultValue={searchParams.get('tag') || ''} placeholder="Tag"/></label><label className="select-wrap filter-field"><span className="sr-only">Filter by author</span><input name="author" defaultValue={searchParams.get('author') || ''} placeholder="Author"/></label><label className="select-wrap filter-field"><span className="sr-only">Filter by language</span><select name="language" defaultValue={searchParams.get('language') || ''}><option value="">All languages</option>{[['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['pt', 'Portuguese'], ['it', 'Italian'], ['ja', 'Japanese'], ['zh', 'Chinese'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['ru', 'Russian'], ['ko', 'Korean']].map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label><label className="select-wrap select-sort"><span className="sr-only">Sort articles</span><select name="sort" defaultValue={searchParams.get('sort') || 'updated'}><option value="updated">Recently updated</option><option value="reading">Reading time</option><option value="revisions">Most revised</option></select><ChevronDown size={14}/></label><button className="button button-dark" type="submit">Apply filters</button><Link className="button button-outline" href="/explore">Clear filters</Link></form><ArticleCards items={(data as ApiPage<ApiArticleSummary> | undefined)?.items || []}/><CursorPagination nextCursor={(data as ApiPage<ApiArticleSummary> | undefined)?.nextCursor}/></>
  if (page === 'search') {
    const response = data as { items?: ApiSearchHit[]; nextCursor?: string | null; mode?: string; model?: string } | undefined
    const semantic = searchParams.get('mode') === 'semantic'
    return <><PageHeading eyebrow="GLOBAL SEARCH" title="Search the commons" description={semantic ? 'Semantic search ranks articles by meaning using on-chain-indexed embeddings.' : 'Find indexed articles, topics, and public contributors.'}/><SearchForm initialQuery={query} action="/search" hidden={semantic ? { mode: 'semantic' } : undefined} /><nav className="history-header" aria-label="Search mode">{[['lexical', 'Keyword'], ['semantic', 'Semantic']].map(([mode, label]) => <Link className={(searchParams.get('mode') || 'lexical') === mode ? 'button button-dark' : 'button button-outline'} href={queryUrl('/search', { q: query, type: searchParams.get('type') || 'all', mode: mode === 'lexical' ? undefined : mode })} key={mode}>{label}</Link>)}</nav>{!semantic && <nav className="history-header" aria-label="Search categories">{['all', 'articles', 'topics', 'contributors'].map((type) => <Link className={(searchParams.get('type') || 'all') === type ? 'button button-dark' : 'button button-outline'} href={queryUrl('/search', { q: query, type, mode: searchParams.get('mode') || undefined })} key={type}>{type[0].toUpperCase() + type.slice(1)}</Link>)}</nav>}{query.length < 2 ? <p>Enter at least two characters to search.</p> : <>{response?.mode === 'semantic' && response.model && <p className="proposal-meta">Semantic results · model {response.model}</p>}<SearchResults items={response?.items || []}/><CursorPagination nextCursor={response?.nextCursor}/></>}</>
  }
  if (page === 'topics') return <><PageHeading eyebrow="FOLLOW YOUR CURIOSITY" title="Topics" description="Explore public topics returned by the content API."/><SearchForm initialQuery={query} action="/topics"/><TopicGrid items={(data as ApiPage<ApiTopic> | undefined)?.items || []}/><CursorPagination nextCursor={(data as ApiPage<ApiTopic> | undefined)?.nextCursor}/></>
  if (page === 'topic') {
    const topic = (data as { topic?: ApiTopic; relatedTopics?: ApiTopic[] } | undefined)?.topic
    const articles = (secondary.data as ApiPage<ApiArticleSummary> | undefined)?.items || []
    if (!topic) return <PageHeading eyebrow="NOT FOUND" title="Topic not found" description="This topic is not available in the API."/>
    const followingTopic = Boolean(topicFollows.data?.some((follow) => follow.topicSlug === topic.slug || follow.topicSlug === slug))
    const toggleFollow = async () => {
      if (!currentUser.data) { setBookmarkError('Connect your wallet and sign in to follow topics.'); return }
      setBookmarkError('')
      try { await setTopicFollow(topic.slug, !followingTopic); await topicFollows.mutate() }
      catch { setBookmarkError('The topic follow could not be updated. Please try again.') }
    }
    return <><PageHeading eyebrow="TOPIC" title={topic.name} description={topic.description}/><div className="explore-controls"><span className="topic-count">{topic.articleCount} {topic.articleCount === 1 ? 'article' : 'articles'}</span>{currentUser.data && <button className={`button ${followingTopic ? 'button-outline' : 'button-dark'}`} onClick={() => void toggleFollow()}>{followingTopic ? 'Following' : 'Follow topic'}</button>}{!currentUser.data && <button className="button button-outline" onClick={() => void signIn()}>Sign in to follow</button>}</div><label className="select-wrap select-sort"><span className="sr-only">Sort articles</span><select aria-label="Sort topic articles" value={searchParams.get('sort') || 'updated'} onChange={(event) => { const params = new URLSearchParams(searchParams.toString()); params.set('sort', event.target.value); params.delete('cursor'); router.push(`${pathname}?${params}`) }}><option value="updated">Recently updated</option><option value="reading">Reading time</option><option value="revisions">Most revised</option></select><ChevronDown size={14}/></label><ArticleCards items={articles}/><CursorPagination nextCursor={(secondary.data as ApiPage<ApiArticleSummary> | undefined)?.nextCursor}/>{(data as { relatedTopics?: ApiTopic[] }).relatedTopics?.length ? <><PageHeading eyebrow="KEEP EXPLORING" title="Related topics" description="More areas connected to this subject."/><TopicGrid items={(data as { relatedTopics: ApiTopic[] }).relatedTopics}/></> : null}</>
  }
  if (page === 'contributors') return <><PageHeading eyebrow="THE PEOPLE BEHIND THE PAGES" title="Contributors" description="Meet public contributors indexed by the content API."/><div className="explore-controls contributor-controls"><SearchForm initialQuery={query} action="/contributors"/><label className="select-wrap select-sort"><span className="sr-only">Sort contributors</span><select aria-label="Sort contributors" value={searchParams.get('sort') || 'recent'} onChange={(event) => { const params = new URLSearchParams(searchParams.toString()); params.set('sort', event.target.value); params.delete('cursor'); router.push(`${pathname}?${params}`) }}><option value="recent">Recently active</option><option value="contributions">Most contributions</option><option value="articles">Most articles</option><option value="revisions">Most revisions</option><option value="verified">Most verified articles</option><option value="reputation">Highest reputation</option><option value="discussion">Most discussions</option><option value="approvalsGiven">Most approvals given</option><option value="reviewsReceived">Most reviews received</option><option value="reviewsGiven">Most active reviewers</option></select><ChevronDown size={14}/></label></div><ContributorList items={(data as ApiPage<ApiContributor> | undefined)?.items || []}/><CursorPagination nextCursor={(data as ApiPage<ApiContributor> | undefined)?.nextCursor}/></>
  if (page === 'leaderboard') {
    const sort = searchParams.get('sort') || 'reputation'
    const allowed = ['reputation', 'contributions', 'verified', 'approvalsGiven', 'reviewsReceived', 'reviewsGiven', 'discussion', 'articles', 'revisions']
    const effectiveSort = allowed.includes(sort) ? sort : 'reputation'
    return <><PageHeading eyebrow="COMMUNITY LEADERBOARD" title="Leaderboard" description="Public contributors ranked by meaningful community work."/><div className="explore-controls"><label className="select-wrap select-sort"><span className="sr-only">Rank contributors by</span><select aria-label="Rank contributors by" value={effectiveSort} onChange={(event) => { const params = new URLSearchParams(searchParams.toString()); params.set('sort', event.target.value); params.delete('cursor'); router.push(`${pathname}?${params}`) }}><option value="reputation">Highest reputation</option><option value="contributions">Most contributions</option><option value="verified">Most verified articles</option><option value="approvalsGiven">Most approvals given</option><option value="reviewsReceived">Most reviews received</option><option value="reviewsGiven">Most active reviewers</option><option value="discussion">Most discussions</option><option value="articles">Most articles</option><option value="revisions">Most revisions</option></select><ChevronDown size={14}/></label></div><ContributorLeaderboard items={(data as ApiPage<ApiContributor> | undefined)?.items || []}/><CursorPagination nextCursor={(data as ApiPage<ApiContributor> | undefined)?.nextCursor}/></>
  }
  if (page === 'contributor') {
    const profile = data as { contributor?: ApiContributor; recentArticles?: ApiArticleSummary[] } | undefined
    if (!profile?.contributor) return <PageHeading eyebrow="NOT FOUND" title="Contributor not found" description="This public contributor is not available in the API."/>
    const person = profile.contributor
    return <><PageHeading eyebrow="CONTRIBUTOR" title={person.name} description={person.bio || `Public profile for @${person.username}.`}/><p>@{person.username} · {person.articles} articles · {person.revisions} revisions{person.joinedAt ? ` · Joined ${dateLabel(person.joinedAt)}` : ''}</p>{person.reputation && <div className="review-summary" role="status"><span><b>{person.reputation.score}</b> reputation</span><span><b>{person.reputation.verifiedArticles}</b> verified articles</span><span><b>{person.reputation.verifiedRevisions}</b> verified revisions</span><span><b>{person.reputation.reviewsReceived}</b> reviews received</span><span><b>{person.reputation.approvalsGiven}</b> approvals given</span><span><b>{person.reputation.consensusMatches}</b> consensus matches</span><span><b>{person.reputation.discussionContributions}</b> discussion contributions</span></div>}{person.walletAddress && <p>Wallet: <code>{person.walletAddress}</code></p>}{contributorExpertise.data?.items.length ? <><PageHeading eyebrow="SUBJECT EXPERTISE" title="Topics" description="Where this contributor's verified work is concentrated."/><div className="recent-list">{contributorExpertise.data.items.map((item) => <Link className="article-row" href={`/topics/${item.topicSlug}`} key={item.topicSlug}><span className="row-main"><b>{item.topic}</b><span>{item.articles} articles · {item.revisions} revisions · {item.verifiedArticles} verified · {item.reviewsReceived} reviews received</span></span></Link>)}</div></> : null}{contributorExpertise.data?.reputation && contributorExpertise.data.reputation.eventCount > 0 ? <><PageHeading eyebrow="REPUTATION" title="Reputation breakdown" description="Points earned from reviewed community work, split by event type and topic."/><div className="review-summary" role="status"><span><b>{contributorExpertise.data.reputation.eventScore}</b> score</span><span><b>{contributorExpertise.data.reputation.eventCount}</b> events</span>{contributorExpertise.data.reputation.byType.map((item) => <span key={item.eventType}><b>{item.points}</b> {item.eventType.replaceAll('_', ' ')}</span>)}</div>{contributorExpertise.data.reputation.byTopic.length ? <div className="recent-list">{contributorExpertise.data.reputation.byTopic.map((item) => <div className="article-row" key={item.topicSlug || item.topic || 'general'}><span className="row-main"><b>{item.topic || 'General'}</b><span>{item.events} event{item.events === 1 ? '' : 's'} · {item.points} points</span></span></div>)}</div> : null}{contributorExpertise.data.events?.length ? <><PageHeading eyebrow="REPUTATION LEDGER" title="Recent reputation events" description="Append-only record of reputation credits and invalidations."/><div className="recent-list">{contributorExpertise.data.events.slice(0, 10).map((event) => <div className="article-row" key={event.id}><span className="row-main"><b>{event.eventType.replaceAll('_', ' ')}</b><span>{event.points} pts{event.topic?.name ? ` · ${event.topic.name}` : ''}{event.articleSlug ? ` · ${event.articleSlug}` : ''}{event.invalidatedAt ? ' · invalidated' : ''}</span></span><span className="row-date">{event.createdAt ? dateLabel(event.createdAt) : ''}</span></div>)}</div></> : null}</> : null}<ArticleCards items={profile.recentArticles || []}/><PageHeading eyebrow="CONTRIBUTOR ACTIVITY" title="Recent activity" description="Public contribution events from the content API."/><ActivityList items={(secondary.data as ApiPage<ApiActivityEvent> | undefined)?.items || []}/></>
  }
  if (page === 'activity') return <><PageHeading eyebrow="COMMUNITY PULSE" title="Activity" description="Recent public activity indexed by the content API."/><form action="/activity" className="explore-controls"><label className="select-wrap field-grow"><span className="sr-only">Activity type</span><select name="type" defaultValue={searchParams.get('type') || ''}><option value="">All activity</option><option value="article-created">Articles created</option><option value="article-updated">Articles updated</option><option value="revision-published">Revisions</option></select><ChevronDown size={14}/></label><label className="select-wrap filter-field"><span className="sr-only">Contributor</span><input name="actor" defaultValue={searchParams.get('actor') || ''} placeholder="Contributor"/></label><button className="button button-dark" type="submit">Filter</button><Link className="button button-outline" href="/activity">Clear</Link></form><ActivityList items={(data as ApiPage<ApiActivityEvent> | undefined)?.items || []}/><CursorPagination nextCursor={(data as ApiPage<ApiActivityEvent> | undefined)?.nextCursor}/></>
  if (page === 'article') {
    const article = (data as { article?: ApiArticle } | undefined)?.article
    if (!article) return <PageHeading eyebrow="NOT FOUND" title="Article not found" description="This article is not available in the API."/>
    return <article className="article-reader"><div className="breadcrumbs"><Link href="/">Home</Link><span>/</span><Link href={`/topics/${article.topicSlug || article.topic.toLowerCase().replaceAll(' ', '-')}`}>{article.topic}</Link></div><span className="article-topic-pill">{article.topic}</span><VerificationBadge status={article.verificationStatus} /><ArticleTransparencyBadge slug={article.slug} /><h1>{article.title}</h1><p className="article-deck">{article.summary}</p><div className="article-byline"><span>{article.author}</span><span>Updated {dateLabel(article.updatedAt)}</span><span className="read-time">{article.readingTime} min read</span><Link className="button button-outline" href={`/articles/${article.slug}/edit`}>Edit</Link><Link className="button button-outline" href={`/articles/${article.slug}/history`}>History</Link><Link className="button button-outline" href={`/articles/${article.slug}/reviews`}>Reviews</Link><Link className="button button-outline" href={`/articles/${article.slug}/discussion`}>Discussion</Link><Link className="button button-outline" href={`/articles/${article.slug}/proposals`}>Proposals</Link><Link className="button button-outline" href={`/articles/${article.slug}/collaborate`}>Collaborate</Link><Link className="button button-outline" href={`/articles/${article.slug}/forks`}>Forks</Link><Link className="button button-outline" href={`/articles/${article.slug}/disputes`}>Disputes</Link><Link className="button button-outline" href={`/articles/${article.slug}/provenance`}>Provenance</Link><Link className="button button-outline" href={`/articles/${article.slug}/read`}>Read</Link><Link className="button button-outline" href={`/articles/${article.slug}/transparency`}>Transparency</Link><Link className="button button-outline" href={`/articles/${article.slug}/claims`}>Claims</Link><Link className="button button-outline" href={`/articles/${article.slug}/analytics`}>Analytics</Link><Link className="button button-outline" href={`/articles/${article.slug}/archive`}>Archive</Link><Link className="button button-outline" href={`/articles/${article.slug}/translations`}>Translations</Link><ArticleFollowButton slug={article.slug}/><ExportArticleDialog slug={article.slug}/><SaveOfflineButton slug={article.slug}/><button className="button button-outline" type="button" disabled={currentUser.isLoading || Boolean(accountError) || Boolean(currentUser.data && savedSlugs.isLoading)} aria-pressed={Boolean(savedSlugs.data?.includes(article.slug))} onClick={async () => { setBookmarkError(''); if (currentUser.error || savedSlugs.error) { setBookmarkError('Your reading list could not be verified. Try again later.'); return } if (!currentUser.data) { setBookmarkError('Connect your wallet and sign in to save articles.'); return } const isSaved = savedSlugs.data?.includes(article.slug) || false; try { await toggleSavedArticle(article.slug, isSaved); await savedSlugs.mutate((items = []) => isSaved ? items.filter((item) => item !== article.slug) : [...items, article.slug], { revalidate: false }) } catch { setBookmarkError('Your reading list could not be updated. Please try again.') } }}>{savedSlugs.data?.includes(article.slug) ? 'Saved' : 'Save article'}</button>{(accountError || bookmarkError) && <p className="api-mode-notice" role="alert">{bookmarkError || 'Your reading list is temporarily unavailable. Article content is still available.'}</p>}</div><div className="article-body"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{article.content}</ReactMarkdown></div><div className="article-tags">{article.tags.map((tag) => <Link key={tag} href={`/search?q=${encodeURIComponent(tag)}`}>{tag}</Link>)}</div>{article.references.length > 0 && <section className="article-references"><h2>References</h2><ol>{article.references.map((reference) => { const href = referenceHref(reference); return <li key={reference}>{href ? <a href={href} target="_blank" rel="noreferrer">{reference}</a> : <span>{reference}</span>}</li> })}</ol></section>}<ArticleSourcesPanel slug={article.slug}/><ArticleRelationsPanel slug={article.slug}/><ArticleLanguageSwitcher slug={article.slug}/><ArticleAiPanel slug={article.slug}/></article>
  }
  if (page === 'history') {
    const revisionDetail = (data as { revision?: ApiRevisionDetail } | undefined)?.revision
    if (revisionDetail) return <article className="article-reader"><PageHeading eyebrow={`REVISION ${revisionDetail.number}`} title={revisionDetail.snapshot.title} description={revisionDetail.summary}/><p>{revisionDetail.author} · {dateLabel(revisionDetail.createdAt)}</p><p><VerificationBadge status={revisionDetail.verificationStatus} /></p><p>Content hash: <code>{revisionDetail.contentHash}</code></p>{revisionDetail.transactionHash && <p>Transaction: <code>{revisionDetail.transactionHash}</code></p>}<div className="article-body"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{revisionDetail.snapshot.content}</ReactMarkdown></div><Link className="button button-outline" href={`/articles/${encodeURIComponent(historySlug || '')}/history`}>Back to revision history</Link></article>
    const revisions = ((data as ApiPage<{ id: string; number: number; author: string; createdAt: string; summary: string; verificationStatus: string; transactionHash?: string | null }> | undefined)?.items || [])
      .slice()
      .sort((left, right) => right.number - left.number)
    const fromId = searchParams.get('fromRevisionId') || revisions.at(-1)?.id || ''
    const toId = searchParams.get('toRevisionId') || revisions[0]?.id || ''
    return <><PageHeading eyebrow="ARTICLE HISTORY" title="Revision history" description="Published revision records from the API index."/><form className="explore-controls" action={`/articles/${encodeURIComponent(historySlug || '')}/history/compare`}><label className="select-wrap field-grow"><span className="sr-only">Older revision</span><select name="fromRevisionId" defaultValue={fromId}>{revisions.map((revision) => <option key={revision.id} value={revision.id}>Revision {revision.number} · {revision.author}</option>)}</select><ChevronDown size={14}/></label><label className="select-wrap field-grow"><span className="sr-only">Newer revision</span><select name="toRevisionId" defaultValue={toId}>{revisions.map((revision) => <option key={revision.id} value={revision.id}>Revision {revision.number} · {revision.author}</option>)}</select><ChevronDown size={14}/></label><button className="button button-dark" type="submit" disabled={revisions.length < 2}>Compare changes</button></form><div className="recent-list">{revisions.map((revision) => <article className="article-row" key={revision.id}><span className="row-main"><b>Revision {revision.number}: {revision.summary}</b><span>{revision.author} · {dateLabel(revision.createdAt)}{revision.transactionHash ? ` · ${revision.transactionHash}` : ''}</span></span><Link className="row-topic" href={`/articles/${encodeURIComponent(historySlug || '')}/history?revisionId=${encodeURIComponent(revision.id)}`}>View revision</Link><VerificationBadge status={revision.verificationStatus} /></article>)}</div><Link className="button button-outline" href={`/articles/${encodeURIComponent(historySlug || '')}/provenance`}>View provenance</Link></>
  }
  if (page === 'provenance') {
    const provenance = data as ApiProvenance | undefined
    if (!provenance?.revisions) return <PageHeading eyebrow="PROVENANCE" title="Provenance" description="Loading the revision proof bundle…"/>
    const shortHash = (value: string | null | undefined) => value ? `${value.slice(0, 10)}…${value.slice(-6)}` : '—'
    return <>
      <PageHeading eyebrow="PROVENANCE" title={`Proof for ${provenance.articleSlug}`} description={`Content hash version ${provenance.contentHashVersion} · generated ${dateLabel(provenance.generatedAt)} · ${provenance.revisionCount} revisions`} />
      <section className="api-mode-notice" role="status">
        <p>{provenance.chain.intact
          ? 'The previousContentHash chain is intact: every revision links to the hash of its predecessor.'
          : `The hash chain is broken at revision ${provenance.chain.firstBreakAtRevision}. Review that revision before trusting later links.`}</p>
        <p>Each revision below shows a recomputed content hash. “Hash OK” means the stored snapshot still matches its recorded hash.</p>
      </section>
      <div className="recent-list">{provenance.revisions.map((revision) => <article className="article-row" key={revision.id}>
        <span className="row-main">
          <b>Revision {revision.number}{revision.summary ? `: ${revision.summary}` : ''}</b>
          <span>
            {revision.author ? `${revision.author.name} (@${revision.author.username})` : 'Unknown author'}
            {revision.author?.walletAddress ? <> · <code>{revision.author.walletAddress}</code></> : ''}
            {revision.createdAt ? ` · ${dateLabel(revision.createdAt)}` : ''}
          </span>
          <span>
            {revision.provenance === 'onchain' ? 'On-chain revision' : 'Editorial / imported — not verified on-chain'}
            {' · '}<VerificationBadge status={revision.verificationStatus} />
            {revision.contentHashValid === true ? ' · Hash OK' : revision.contentHashValid === false ? ' · Hash MISMATCH' : ''}
            {revision.chainLinkValid === false ? ' · Chain link broken' : ''}
          </span>
          <span>Content hash <code title={revision.contentHash || ''}>{shortHash(revision.contentHash)}</code>{revision.transactionHash ? <> · Tx <code title={revision.transactionHash}>{shortHash(revision.transactionHash)}</code></> : null}</span>
          {revision.publication && <span>Publication: {revision.publication.status}{revision.publication.failureReason ? ` — ${revision.publication.failureReason}` : ''}{revision.publication.explorerUrl ? <> · <a href={revision.publication.explorerUrl} target="_blank" rel="noreferrer">Explorer</a></> : null}</span>}
          {revision.reviews.length > 0 && <span>{revision.reviews.length} review{revision.reviews.length === 1 ? '' : 's'}: {revision.reviews.map((review) => `${review.verdict}${review.reviewer ? ` by @${review.reviewer.username}` : ''}`).join(', ')}</span>}
        </span>
        <Link className="row-topic" href={`/articles/${encodeURIComponent(provenance.articleSlug)}/history?revisionId=${encodeURIComponent(revision.id)}`}>View revision</Link>
        {revision.verificationStatus === 'verified' && <AttributionCertificate slug={provenance.articleSlug} revisionId={revision.id} />}
      </article>)}</div>
      <p className="article-deck">This response is a self-contained proof bundle: recompute each content hash from the revision snapshot and check that previousContentHash values match the preceding revision.</p>
    </>
  }
  if (page === 'dashboard' || page === 'contributions') {
    const user = (data as { user?: { displayName?: string | null; username?: string | null } } | undefined)?.user
    const contributions = (secondary.data as ApiPage<{ id: string; type: string; articleSlug: string; createdAt: string; summary: string }> | undefined)?.items || []
    const drafts = userDrafts.data || []
    if (page === 'dashboard') return <><PageHeading eyebrow="YOUR SPACE IN THE COMMONS" title={user?.displayName ? `Welcome, ${user.displayName}` : 'Your dashboard'} description={user?.username ? `@${user.username} · Your account activity and private workspace.` : 'Your account activity and private workspace.'}/><div className="dashboard-grid"><div className="dashboard-card"><span className="eyebrow">CONTRIBUTIONS</span><h3>{contributions.length}</h3><p>Recent records returned by the content API.</p><Link href="/contributions">View contributions</Link></div><div className="dashboard-card"><span className="eyebrow">SAVED ARTICLES</span><h3>{savedSlugs.data?.length || 0}</h3><p>Private bookmarks stored against your wallet address.</p><Link href="/saved">View saved articles</Link></div><div className="dashboard-card"><span className="eyebrow">PRIVATE DRAFTS</span><h3>{drafts.length}</h3><p>Unpublished work saved to your account.</p><Link href="/articles/new">Create an article</Link></div></div><PageHeading eyebrow="RECENT ACTIVITY" title="Your contributions" description="Recent published work from your authenticated account."/><div className="recent-list">{contributions.slice(0, 8).map((item) => <Link className="article-row" href={`/articles/${item.articleSlug}`} key={item.id}><span className="row-main"><b>{item.summary}</b><span>{item.type} · {dateLabel(item.createdAt)}</span></span></Link>)}</div><PageHeading eyebrow="ACCOUNT UPDATES" title="Recent notifications" description="Recent private notifications from the content API."/><div className="recent-list">{(dashboardNotifications.data?.items || []).map((item) => <article className="article-row" key={item.id}><span className="row-main"><b>{item.title}</b><span>{item.body} · {dateLabel(item.createdAt)}</span></span><span className="row-topic">{item.readAt ? 'Read' : 'Unread'}</span></article>)}</div></>
    const tab = searchParams.get('tab') || 'articles'
    const filtered = contributions.filter((item) => tab === 'articles' ? item.type === 'article-created' : tab === 'revisions' ? item.type !== 'article-created' : false)
    return <><PageHeading eyebrow="YOUR WORK" title={user?.displayName ? `${user.displayName}’s contributions` : 'My contributions'} description="Published contribution history and drafts from your account."/><nav className="history-header" aria-label="Contribution categories">{['articles', 'revisions', 'drafts'].map((item) => <Link className={tab === item ? 'button button-dark' : 'button button-outline'} href={`/contributions?tab=${item}`} key={item}>{item[0].toUpperCase() + item.slice(1)}</Link>)}</nav>{tab === 'drafts' ? drafts.length ? <div className="recent-list">{drafts.map((draft) => <Link className="article-row" href={draft.article_slug ? `/articles/${draft.article_slug}/edit?draft=${draft.id}` : `/articles/new?draft=${draft.id}`} key={draft.id}><span className="row-main"><b>{draft.title || 'Untitled draft'}</b><span>{draft.topic || 'No topic'} · Draft</span></span></Link>)}</div> : <div className="empty-state"><h3>No drafts yet</h3><p>Saved article drafts will appear here.</p><Link className="button button-outline" href="/articles/new">Create an article</Link></div> : filtered.length ? <div className="recent-list">{filtered.map((item) => <Link className="article-row" href={`/articles/${item.articleSlug}`} key={item.id}><span className="row-main"><b>{item.summary}</b><span>{item.type} · {dateLabel(item.createdAt)}</span></span></Link>)}</div> : <div className="empty-state"><h3>{tab === 'articles' ? 'No published articles yet' : 'No revisions yet'}</h3><p>{tab === 'articles' ? 'Articles you publish will appear here once they are indexed by the content API.' : 'Revisions and updates to published articles will appear here.'}</p><Link className="button button-outline" href="/articles/new">Create an article</Link></div>}</>
  }
  if (page === 'notifications') {
    const notifications = (data as { items?: Notification[] } | undefined)?.items || []
    const unread = notifications.filter((item) => !item.readAt)
    const markNotification = async (id: string) => {
      setNotificationError('')
      setNotificationNotice('')
      setPendingNotificationId(id)
      try {
        await primary.mutate(async (current) => {
          const response = await fetch(`/api/content/me/notifications/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ read: true }) })
          if (!response.ok) throw new Error('Could not update this notification.')
          const result = await response.json() as { notification?: Notification }
          const currentData = current as { items?: Notification[] } | undefined
          const items = currentData?.items || []
          return { ...currentData, items: items.map((item) => item.id === id ? result.notification || { ...item, readAt: new Date().toISOString() } : item) }
        }, { optimisticData: { items: notifications.map((item) => item.id === id ? { ...item, readAt: new Date().toISOString() } : item) }, rollbackOnError: true, revalidate: true })
        setNotificationNotice('Notification marked as read.')
      } catch {
        setNotificationError('Notification could not be updated. Please retry.')
      } finally {
        setPendingNotificationId(null)
      }
    }
    const markAll = async () => {
      setNotificationError('')
      setNotificationNotice('')
      setMarkingAll(true)
      try {
        await primary.mutate(async (current) => {
          const response = await fetch('/api/content/me/notifications/read-all', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
          if (!response.ok) throw new Error('Could not mark notifications as read.')
          await response.json().catch(() => null)
          const timestamp = new Date().toISOString()
          const currentData = current as { items?: Notification[] } | undefined
          return { ...currentData, items: (currentData?.items || []).map((item) => ({ ...item, readAt: item.readAt || timestamp })) }
        }, { optimisticData: { items: notifications.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() })) }, rollbackOnError: true, revalidate: true })
        setNotificationNotice('All notifications marked as read.')
      } catch {
        setNotificationError('Notifications could not be updated. Please retry.')
      } finally {
        setMarkingAll(false)
      }
    }
    return <><PageHeading eyebrow="YOUR INBOX" title="Notifications" description={`${unread.length} unread notification${unread.length === 1 ? '' : 's'} from the content API.`}/>{notificationError && <p className="api-mode-notice" role="alert">{notificationError}</p>}{notificationNotice && <p className="api-mode-notice" role="status">{notificationNotice}</p>}{unread.length > 0 && <button className="button button-outline" disabled={markingAll || pendingNotificationId !== null} onClick={() => void markAll()}>{markingAll ? 'Updating…' : 'Mark all as read'}</button>}<div className="recent-list">{notifications.map((item) => <article className="article-row" key={item.id}><span className="row-main"><b>{item.title}</b><span>{item.body} · {dateLabel(item.createdAt)}</span></span>{item.targetUrl && <Link className="row-topic" href={item.targetUrl}>Open</Link>}{!item.readAt && <button className="button button-outline" disabled={markingAll || pendingNotificationId !== null} onClick={() => void markNotification(item.id)}>{pendingNotificationId === item.id ? 'Updating…' : 'Mark as read'}</button>}{item.readAt && <span className="row-topic">Read</span>}</article>)}</div></>
  }
  return null
}
