'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import useSWR from 'swr'
import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import type { ApiActivityEvent, ApiArticle, ApiArticleSummary, ApiContributor, ApiPage, ApiSearchHit, ApiTopic } from '@/lib/api-schemas'

type ApiStatus = { configured: boolean }
type Notification = { id: string; title: string; body: string; createdAt: string; readAt?: string | null; targetUrl?: string | null }
type ApiPayload = ApiPage<ApiArticleSummary> | ApiPage<ApiTopic> | ApiPage<ApiContributor> | ApiPage<ApiActivityEvent> | ApiArticle | { article?: ApiArticle; topic?: ApiTopic; relatedTopics?: ApiTopic[]; contributor?: ApiContributor; recentArticles?: ApiArticleSummary[]; query?: string; items?: ApiSearchHit[] } | { user?: { id: string; displayName?: string | null } } | { items?: Notification[] }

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

function ArticleCards({ items }: { items: ApiArticleSummary[] }) {
  if (!items.length) return <div className="empty-state"><h3>No articles yet</h3><p>The API returned no published articles for this view.</p></div>
  return <div className="featured-grid">{items.map((article) => <article className="article-card" key={article.id}>
    <div className="article-card-top"><Link className="topic-label" href={`/topics/${article.topicSlug || article.topic.toLowerCase().replaceAll(' ', '-')}`}>{article.topic}</Link><span className="demo-note">{article.verificationStatus}</span></div>
    <h3><Link href={`/articles/${article.slug}`}>{article.title}</Link></h3><p className="article-summary">{article.summary}</p>
    <div className="article-card-bottom"><span className="author-mini"><span>{article.author}</span><span className="meta-dot">·</span><span>{dateLabel(article.updatedAt)}</span></span><span className="read-time">{article.readingTime} min</span></div>
  </article>)}</div>
}

function TopicGrid({ items }: { items: ApiTopic[] }) {
  if (!items.length) return <div className="empty-state"><h3>No topics found</h3><p>There are no topics available from the content API.</p></div>
  return <div className="topic-grid topic-directory">{items.map((topic, index) => <Link href={`/topics/${topic.slug}`} className="topic-tile topic-tile-large" key={topic.slug}>
    <span className={`topic-icon topic-icon-${index % 4}`}>{topic.icon || topic.name.slice(0, 1)}</span><span className="topic-title">{topic.name}</span><span className="topic-count">{topic.articleCount} articles</span><span className="topic-description">{topic.description}</span>
  </Link>)}</div>
}

function ContributorList({ items }: { items: ApiContributor[] }) {
  if (!items.length) return <div className="empty-state"><h3>No contributors found</h3><p>The API returned no public contributors.</p></div>
  return <div className="contributors-grid">{items.map((person) => <Link className="contributor-card" href={`/contributors/${person.username}`} key={person.username}>
    <span className="avatar avatar-sage">{person.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2)}</span><strong>{person.name}</strong><span>@{person.username}</span><p>{person.bio || 'Public contributor'}</p><small>{person.articles} articles · {person.revisions} revisions</small>
  </Link>)}</div>
}

function ActivityList({ items }: { items: ApiActivityEvent[] }) {
  if (!items.length) return <div className="empty-state"><h3>No recent activity</h3><p>Community updates will appear here when indexed by the API.</p></div>
  return <div className="recent-list">{items.map((item) => <Link className="article-row" href={`/articles/${item.articleSlug}`} key={item.id}>
    <span className="row-icon">{item.type === 'article-created' ? '＋' : '↻'}</span><span className="row-main"><b>{item.summary}</b><span>{item.actor} · {dateLabel(item.createdAt)}</span></span><span className="row-topic">{item.verificationStatus}</span>
  </Link>)}</div>
}

function PageHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div className="page-intro"><div className="page-heading"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div></div>
}

function RequestState({ loading, error, onRetry }: { loading: boolean; error?: Error; onRetry: () => void }) {
  if (loading) return <p className="page-loading" role="status">Loading verified content…</p>
  if (!error) return null
  return <section className="api-mode-notice" role="alert"><span className="eyebrow">CONTENT API</span><h2>Content could not be loaded</h2><p>{error.message}</p><button className="button button-outline" onClick={onRetry}>Try again</button></section>
}

function SearchForm({ initialQuery, action }: { initialQuery: string; action: string }) {
  const [value, setValue] = useState(initialQuery)
  return <form action={action} className="explore-search"><label className="sr-only" htmlFor="api-search-query">Search articles, topics, and contributors</label><input id="api-search-query" name="q" placeholder="Search the commons…" value={value} onChange={(event) => setValue(event.target.value)} /><button className="button button-outline" type="submit">Search</button></form>
}

function SearchResults({ items }: { items: ApiSearchHit[] }) {
  if (!items.length) return <div className="empty-state"><h3>No matches found</h3><p>Try a different phrase or search category.</p></div>
  return <div className="recent-list">{items.map((hit) => {
    if (hit.type === 'article') return <Link className="article-row" href={`/articles/${hit.article.slug}`} key={`article-${hit.article.id}`}><span className="row-main"><b>{hit.article.title}</b><span>{hit.article.summary}</span></span><span className="row-topic">Article</span></Link>
    if (hit.type === 'topic') return <Link className="article-row" href={`/topics/${hit.topic.slug}`} key={`topic-${hit.topic.slug}`}><span className="row-main"><b>{hit.topic.name}</b><span>{hit.topic.description}</span></span><span className="row-topic">Topic</span></Link>
    return <Link className="article-row" href={`/contributors/${hit.contributor.username}`} key={`contributor-${hit.contributor.username}`}><span className="row-main"><b>{hit.contributor.name}</b><span>{hit.contributor.bio || `@${hit.contributor.username}`}</span></span><span className="row-topic">Contributor</span></Link>
  })}</div>
}

export function ApiModeContent() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const query = searchParams.get('q')?.trim() || ''
  const topicFilter = searchParams.get('topic') || ''
  const slug = pathname.split('/').filter(Boolean).at(-1) || ''
  const articleSlug = pathname.match(/^\/articles\/([^/]+)$/)?.[1]
  const historySlug = pathname.match(/^\/articles\/([^/]+)\/history(?:\/compare)?$/)?.[1]
  const page = pathname === '/' ? 'home'
    : pathname === '/explore' ? 'explore'
    : pathname === '/search' ? 'search'
    : pathname === '/topics' ? 'topics'
    : /^\/topics\/[^/]+$/.test(pathname) ? 'topic'
    : pathname === '/contributors' ? 'contributors'
    : /^\/contributors\/[^/]+$/.test(pathname) ? 'contributor'
    : pathname === '/activity' ? 'activity'
    : historySlug ? 'history'
    : articleSlug ? 'article'
    : pathname === '/dashboard' || pathname === '/contributions' ? 'contributions'
    : pathname === '/notifications' ? 'notifications'
    : 'unsupported'

  const status = useSWR<ApiStatus>('/api/content/status', fetchApiJson<ApiStatus>)
  let primaryUrl: string | null = null
  let secondaryUrl: string | null = null
  if (page === 'home') primaryUrl = '/api/content/articles?limit=9'
  if (page === 'explore') primaryUrl = queryUrl('/api/content/articles', { q: query, topic: topicFilter, sort: searchParams.get('sort') || 'updated', limit: '30' })
  if (page === 'search' && query.length >= 2) primaryUrl = queryUrl('/api/content/search', { q: query, type: searchParams.get('type') || 'all', limit: '50' })
  if (page === 'topics') primaryUrl = '/api/content/topics?limit=100'
  if (page === 'topic') { primaryUrl = `/api/content/topics/${encodeURIComponent(slug)}`; secondaryUrl = `/api/content/topics/${encodeURIComponent(slug)}/articles?limit=30` }
  if (page === 'contributors') primaryUrl = queryUrl('/api/content/contributors', { q: query, sort: searchParams.get('sort') || 'recent', limit: '50' })
  if (page === 'contributor') primaryUrl = `/api/content/contributors/${encodeURIComponent(slug)}`
  if (page === 'activity') primaryUrl = '/api/content/activity?limit=30'
  if (page === 'article' && articleSlug) primaryUrl = `/api/content/articles/${encodeURIComponent(articleSlug)}`
  if (page === 'history' && historySlug) primaryUrl = `/api/content/articles/${encodeURIComponent(historySlug)}/revisions?limit=50`
  if (page === 'contributions') { primaryUrl = '/api/content/me'; secondaryUrl = '/api/content/me/contributions?limit=50' }
  if (page === 'notifications') primaryUrl = '/api/content/me/notifications?limit=50'

  const apiEnabled = status.data?.configured === true
  const primary = useSWR<ApiPayload>(apiEnabled ? primaryUrl : null, fetchApiJson<ApiPayload>)
  const secondary = useSWR<ApiPayload>(apiEnabled ? secondaryUrl : null, fetchApiJson<ApiPayload>)

  if (status.isLoading) return <p className="page-loading" role="status">Checking API configuration…</p>
  if (status.error) return <RequestState loading={false} error={status.error} onRetry={() => void status.mutate()} />
  if (!status.data?.configured) return <section className="api-mode-notice" role="status"><span className="eyebrow">API MODE</span><h2>Backend URL not configured</h2><p>Set the server-only <code>BACKEND_API_URL</code> to the approved API base URL. This page will not fall back to demo fixtures.</p></section>
  if (page === 'unsupported') return <section className="api-mode-notice" role="status"><span className="eyebrow">API MODE</span><h2>This view is not backed by the content API</h2><p>Drafts, bookmarks, profile preferences, and publication actions remain in Supabase or require additional approved backend and wallet contracts.</p></section>

  const data = primary.data
  const loading = primary.isLoading || (secondaryUrl !== null && secondary.isLoading)
  const error = primary.error || secondary.error
  if (error) return <RequestState loading={false} error={error} onRetry={() => { void primary.mutate(); void secondary.mutate() }} />
  if (loading) return <RequestState loading onRetry={() => undefined} />

  if (page === 'home') {
    const articles = (data as ApiPage<ApiArticleSummary> | undefined)?.items || []
    return <><section className="hero"><div className="hero-copy"><div className="hero-eyebrow"><span className="eyebrow-line" />A KNOWLEDGE COMMONS FOR EVERYONE</div><h1>Knowledge belongs<br />to <em>everyone.</em></h1><p>Discover, create, and improve knowledge together. An open commons with transparent contributions and verifiable history.</p><SearchForm initialQuery="" action="/search"/><div className="hero-ctas"><Link className="button button-dark" href="/explore">Explore the commons</Link></div></div><div className="hero-art" aria-label="Abstract botanical illustration representing interconnected knowledge"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="orbit orbit-three"/><div className="art-sun"/><div className="art-stem stem-a"/><div className="art-stem stem-b"/><div className="art-leaf leaf-a"/><div className="art-leaf leaf-b"/><div className="art-leaf leaf-c"/><div className="art-leaf leaf-d"/><div className="art-node node-a"/><div className="art-node node-b"/><div className="art-node node-c"/><div className="art-caption">Live content from the API</div></div></section><PageHeading eyebrow="INDEXED CONTENT" title="Recently published" description="Published articles returned by the configured Decipedia API."/><ArticleCards items={articles}/></>
  }
  if (page === 'explore') return <><PageHeading eyebrow="THE KNOWLEDGE COMMONS" title="Explore" description="Search and filter published knowledge from the API."/><SearchForm initialQuery={query} action="/explore"/><ArticleCards items={(data as ApiPage<ApiArticleSummary> | undefined)?.items || []}/></>
  if (page === 'search') return <><PageHeading eyebrow="GLOBAL SEARCH" title="Search the commons" description="Find indexed articles, topics, and public contributors."/><SearchForm initialQuery={query} action="/search"/>{query.length < 2 ? <p>Enter at least two characters to search.</p> : <SearchResults items={(data as { items?: ApiSearchHit[] } | undefined)?.items || []}/>}</>
  if (page === 'topics') return <><PageHeading eyebrow="FOLLOW YOUR CURIOSITY" title="Topics" description="Explore public topics returned by the content API."/><TopicGrid items={(data as ApiPage<ApiTopic> | undefined)?.items || []}/></>
  if (page === 'topic') {
    const topic = (data as { topic?: ApiTopic } | undefined)?.topic
    const articles = (secondary.data as ApiPage<ApiArticleSummary> | undefined)?.items || []
    if (!topic) return <PageHeading eyebrow="NOT FOUND" title="Topic not found" description="This topic is not available in the API."/>
    return <><PageHeading eyebrow="TOPIC" title={topic.name} description={topic.description}/><span className="topic-count">{topic.articleCount} articles</span><ArticleCards items={articles}/></>
  }
  if (page === 'contributors') return <><PageHeading eyebrow="THE PEOPLE BEHIND THE PAGES" title="Contributors" description="Meet public contributors indexed by the content API."/><SearchForm initialQuery={query} action="/contributors"/><ContributorList items={(data as ApiPage<ApiContributor> | undefined)?.items || []}/></>
  if (page === 'contributor') {
    const profile = (data as { contributor?: ApiContributor; recentArticles?: ApiArticleSummary[] } | undefined)
    if (!profile?.contributor) return <PageHeading eyebrow="NOT FOUND" title="Contributor not found" description="This public contributor is not available in the API."/>
    return <><PageHeading eyebrow="CONTRIBUTOR" title={profile.contributor.name} description={profile.contributor.bio || `Public profile for @${profile.contributor.username}.`}/><p>@{profile.contributor.username} · {profile.contributor.articles} articles · {profile.contributor.revisions} revisions</p><ArticleCards items={profile.recentArticles || []}/></>
  }
  if (page === 'activity') return <><PageHeading eyebrow="COMMUNITY PULSE" title="Activity" description="Recent public activity indexed by the content API."/><ActivityList items={(data as ApiPage<ApiActivityEvent> | undefined)?.items || []}/></>
  if (page === 'article') {
    const article = (data as { article?: ApiArticle } | undefined)?.article
    if (!article) return <PageHeading eyebrow="NOT FOUND" title="Article not found" description="This article is not available in the API."/>
    return <article className="article-reader"><div className="breadcrumbs"><Link href="/">Home</Link><span>/</span><Link href={`/topics/${article.topicSlug || article.topic.toLowerCase().replaceAll(' ', '-')}`}>{article.topic}</Link></div><span className="article-topic-pill">{article.topic}</span><span className="demo-note">{article.verificationStatus}</span><h1>{article.title}</h1><p className="article-deck">{article.summary}</p><div className="article-byline"><span>{article.author}</span><span>Updated {dateLabel(article.updatedAt)}</span><span className="read-time">{article.readingTime} min read</span></div><div className="article-body"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{article.content}</ReactMarkdown></div><div className="article-tags">{article.tags.map((tag) => <Link key={tag} href={`/search?q=${encodeURIComponent(tag)}`}>{tag}</Link>)}</div>{article.references.length > 0 && <section className="article-references"><h2>References</h2><ol>{article.references.map((reference) => <li key={reference}><a href={reference} target="_blank" rel="noreferrer">{reference}</a></li>)}</ol></section>}</article>
  }
  if (page === 'history') {
    const revisions = (data as ApiPage<{ id: string; number: number; author: string; createdAt: string; summary: string; verificationStatus: string }> | undefined)?.items || []
    return <><PageHeading eyebrow="ARTICLE HISTORY" title="Revision history" description="Published revision records from the API index."/><div className="recent-list">{revisions.map((revision) => <article className="article-row" key={revision.id}><span className="row-main"><b>Revision {revision.number}: {revision.summary}</b><span>{revision.author} · {dateLabel(revision.createdAt)}</span></span><span className="row-topic">{revision.verificationStatus}</span></article>)}</div></>
  }
  if (page === 'contributions') {
    const user = (data as { user?: { displayName?: string | null } } | undefined)?.user
    const contributions = (secondary.data as ApiPage<{ id: string; type: string; articleSlug: string; createdAt: string; summary: string }> | undefined)?.items || []
    return <><PageHeading eyebrow="YOUR WORK" title={user?.displayName ? `${user.displayName}’s contributions` : 'My contributions'} description="Authenticated contribution history from the API."/><div className="recent-list">{contributions.map((item) => <Link className="article-row" href={`/articles/${item.articleSlug}`} key={item.id}><span className="row-main"><b>{item.summary}</b><span>{item.type} · {dateLabel(item.createdAt)}</span></span></Link>)}</div></>
  }
  if (page === 'notifications') {
    const notifications = (data as { items?: Notification[] } | undefined)?.items || []
    return <><PageHeading eyebrow="YOUR INBOX" title="Notifications" description="Authenticated notifications returned by the API."/><div className="recent-list">{notifications.map((item) => <article className="article-row" key={item.id}><span className="row-main"><b>{item.title}</b><span>{item.body} · {dateLabel(item.createdAt)}</span></span><span className="row-topic">{item.readAt ? 'Read' : 'Unread'}</span></article>)}</div></>
  }
  return null
}
