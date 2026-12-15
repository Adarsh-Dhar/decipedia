'use client'

// Same-origin /api/content/* calls carry the httpOnly session cookie
// automatically; no explicit auth headers are needed.

export type SavedDraft = {
  id: string
  title: string
  slug?: string
  summary: string
  topic: string
  tags: string[]
  references: string[]
  content: string
  article_slug: string | null
  saved_at: string | null
  articleSlug?: string | null
  savedAt?: string | null
}

type ApiDraft = {
  id: string
  title: string
  summary: string
  topic: string
  tags: string[]
  references: string[]
  content: string
  articleSlug: string | null
  savedAt: string | null
  updatedAt: string | null
}

async function accountFetch(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`/api/content${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init?.headers || {}) },
    cache: 'no-store',
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(body?.error?.message || `The account request failed (${response.status}).`)
  }
  return body
}

function toSavedDraft(draft: ApiDraft): SavedDraft {
  return {
    id: draft.id,
    title: draft.title,
    summary: draft.summary,
    topic: draft.topic,
    tags: draft.tags || [],
    references: draft.references || [],
    content: draft.content,
    article_slug: draft.articleSlug,
    articleSlug: draft.articleSlug,
    saved_at: draft.savedAt,
    savedAt: draft.savedAt,
  }
}

export type SavedBookmark = {
  articleSlug: string
  collectionId: string | null
  collectionName: string | null
  readAt: string | null
  progress: number | null
  savedAt: string | null
  article: {
    slug: string
    title: string
    summary: string
    topic: string
    topicSlug: string | null
    status: string
    updatedAt: string | null
  } | null
}

export async function getSavedBookmarks(): Promise<SavedBookmark[]> {
  const body = await accountFetch('/me/bookmarks') as { items?: SavedBookmark[] }
  return body.items || []
}

export async function getSavedArticleSlugs(): Promise<string[]> {
  const items = await getSavedBookmarks()
  return items.map((item) => item.articleSlug)
}

export type BookmarkCollection = {
  id: string
  name: string
  description: string
  shareToken: string | null
  shared: boolean
  articleCount: number
  createdAt: string | null
  updatedAt: string | null
}

export type TopicFollow = {
  topicId: string
  topicSlug: string
  topicName: string
  followedAt: string | null
}

export async function getBookmarkCollections(): Promise<BookmarkCollection[]> {
  const body = await accountFetch('/me/bookmark-collections') as { items?: BookmarkCollection[] }
  return body.items || []
}

export async function createBookmarkCollection(input: { name: string; description?: string; shared?: boolean }): Promise<BookmarkCollection> {
  const body = await accountFetch('/me/bookmark-collections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }) as { collection?: BookmarkCollection }
  return body.collection as BookmarkCollection
}

export async function updateBookmarkCollection(id: string, input: { name?: string; description?: string; shared?: boolean }): Promise<BookmarkCollection> {
  const body = await accountFetch(`/me/bookmark-collections/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }) as { collection?: BookmarkCollection }
  return body.collection as BookmarkCollection
}

export async function deleteBookmarkCollection(id: string) {
  await accountFetch(`/me/bookmark-collections/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })
}

export async function updateSavedBookmark(articleSlug: string, input: { collectionId?: string | null; read?: boolean; progress?: number }) {
  await accountFetch(`/me/bookmarks/${encodeURIComponent(articleSlug)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

// Account-level reading progress — works for any article, including ones
// saved only for offline reading that were never bookmarked. Throws on
// failure so callers can keep the entry queued for a later retry.
export async function syncReadingProgress(articleSlug: string, progress: number) {
  await accountFetch('/me/reading-progress', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ articleSlug, progress }),
  })
}

export async function getTopicFollows(): Promise<TopicFollow[]> {
  const body = await accountFetch('/me/followed-topics') as { items?: TopicFollow[] }
  return body.items || []
}

export async function setTopicFollow(topicSlug: string, following: boolean) {
  await accountFetch(`/me/followed-topics/${encodeURIComponent(topicSlug)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ following }),
  })
}

export function bookmarkExportUrl(format: 'json' | 'md' | 'html' | 'pdf' = 'json', collectionId?: string) {
  const params = new URLSearchParams({ format })
  if (collectionId) params.set('collectionId', collectionId)
  return `/api/content/me/bookmarks/export?${params.toString()}`
}

export async function toggleSavedArticle(slug: string, saved: boolean, options: { collectionId?: string } = {}) {
  if (saved) {
    await accountFetch(`/me/bookmarks/${encodeURIComponent(slug)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })
  } else {
    await accountFetch('/me/bookmarks', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ articleSlug: slug, collectionId: options.collectionId }) })
  }
  return true
}

export async function listUserDrafts(): Promise<SavedDraft[]> {
  const body = await accountFetch('/me/drafts') as { items?: ApiDraft[] }
  return (body.items || []).map(toSavedDraft)
}

export async function saveUserDraft(draft: Omit<SavedDraft, 'saved_at'> & { saved_at?: string }) {
  await accountFetch(`/me/drafts/${encodeURIComponent(draft.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: draft.title,
      summary: draft.summary,
      topic: draft.topic,
      tags: draft.tags,
      references: draft.references,
      content: draft.content,
      articleSlug: draft.article_slug ?? draft.articleSlug ?? null,
    }),
  })
  return true
}

export async function removeUserDraft(id: string) {
  await accountFetch(`/me/drafts/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' } })
}

export type UserTheme = 'light' | 'dark' | 'system'

export async function getUserTheme(): Promise<UserTheme | null> {
  const body = await accountFetch('/me/preferences') as { theme?: string }
  return (body.theme as UserTheme) || 'system'
}

export async function saveUserTheme(theme: UserTheme) {
  await accountFetch('/me/preferences', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme }) })
  return true
}

export type OwnProfile = { display_name: string; bio: string; username?: string | null; walletAddress?: string | null }

export async function getOwnProfile(): Promise<OwnProfile | null> {
  const body = await accountFetch('/me/profile') as { contributor?: { name: string; bio: string | null; username: string; walletAddress: string | null } | null }
  if (!body.contributor) return null
  return {
    display_name: body.contributor.name,
    bio: body.contributor.bio || '',
    username: body.contributor.username,
    walletAddress: body.contributor.walletAddress,
  }
}

export async function saveOwnProfile(profile: { display_name: string; bio: string }) {
  await accountFetch('/me/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: profile.display_name, bio: profile.bio }),
  })
  return true
}
