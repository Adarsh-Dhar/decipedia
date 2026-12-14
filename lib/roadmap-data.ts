'use client'

// Same-origin /api/content/* calls carry the httpOnly session cookie
// automatically; no explicit auth headers are needed.

export type CommunityRef = { username: string; name: string }

export type Community = {
  id: string
  slug: string
  name: string
  description: string
  topic: { name: string; slug: string | null } | null
  createdBy: CommunityRef | null
  createdById?: string | null
  memberCount: number
  articleCount: number
  viewerRole?: 'creator' | 'steward' | 'member' | null
  createdAt?: string | null
}

export type CommunityMember = {
  contributorId: string
  role: 'member' | 'steward'
  joinedAt?: string | null
  contributor: CommunityRef | null
  ownerAddress?: string | null
}

export type CommunityArticle = {
  articleId: string
  articleSlug: string
  title: string
  summary: string
  tags: string[]
  addedBy: CommunityRef | null
  addedAt?: string | null
  review: {
    status: 'none' | 'requested' | 'reviewed'
    flaggedAt?: string | null
    reviewedAt?: string | null
    note?: string | null
  }
}

export type CommunityDetail = {
  community: Community
  stewards: CommunityMember[]
  featuredArticles: CommunityArticle[]
}

export type LearningPathItem = {
  position: number
  articleId: string
  articleSlug: string
  title: string
  summary: string
  tags: string[]
  note: string
}

export type LearningPathProgress = {
  completed: number
  total: number
  items: { articleId: string; completed: boolean }[]
}

export type LearningPath = {
  id: string
  slug: string
  title: string
  description: string
  author: CommunityRef | null
  authorId?: string | null
  status: 'draft' | 'published' | 'archived'
  publishedAt?: string | null
  itemCount?: number
  items?: LearningPathItem[]
  progress?: LearningPathProgress | null
  createdAt?: string | null
  updatedAt?: string | null
}

export type GovernanceTally = {
  for: number
  against: number
  abstain: number
  total: number
  quorumMet: boolean
  decided: number
  threshold: number
}

export type GovernanceProposal = {
  id: string
  title: string
  body: string
  category: 'policy' | 'editorial-rule' | 'other'
  author: CommunityRef | null
  status: 'open' | 'passed' | 'failed' | 'withdrawn'
  persistedStatus?: 'open' | 'passed' | 'failed' | 'withdrawn'
  opensAt?: string | null
  closesAt?: string | null
  quorum: number
  passThreshold: number
  tally?: GovernanceTally | null
  closedAt?: string | null
  viewerVote?: 'for' | 'against' | 'abstain' | null
  createdAt?: string | null
  updatedAt?: string | null
}

async function roadmapFetch(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`/api/content${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers || {}) },
    cache: 'no-store',
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(body?.error?.message || `The request failed (${response.status}).`)
  }
  return body
}

const enc = encodeURIComponent

export const communityApi = {
  list: (cursor?: string) => roadmapFetch(`/communities?limit=50${cursor ? `&cursor=${enc(cursor)}` : ''}`) as Promise<{ items: Community[]; nextCursor?: string | null }>,
  get: (slug: string) => roadmapFetch(`/communities/${enc(slug)}`) as Promise<CommunityDetail>,
  getAuthed: (slug: string) => roadmapFetch(`/me/communities/${enc(slug)}`) as Promise<CommunityDetail>,
  articles: (slug: string) => roadmapFetch(`/communities/${enc(slug)}/articles?limit=100`) as Promise<{ items: CommunityArticle[]; nextCursor?: string | null }>,
  members: (slug: string) => roadmapFetch(`/communities/${enc(slug)}/members`) as Promise<{ items: CommunityMember[] }>,
  mine: () => roadmapFetch('/me/communities') as Promise<{ items: Community[] }>,
  create: (input: { name: string; slug?: string; description?: string; topic?: string }) =>
    roadmapFetch('/me/communities', { method: 'POST', body: JSON.stringify(input) }) as Promise<{ community: Community }>,
  join: (slug: string) => roadmapFetch(`/me/communities/${enc(slug)}/join`, { method: 'POST', body: '{}' }) as Promise<unknown>,
  leave: (slug: string) => roadmapFetch(`/me/communities/${enc(slug)}/leave`, { method: 'POST', body: '{}' }) as Promise<unknown>,
  addArticle: (slug: string, articleSlug: string) =>
    roadmapFetch(`/me/communities/${enc(slug)}/articles`, { method: 'POST', body: JSON.stringify({ articleSlug }) }) as Promise<unknown>,
  removeArticle: (slug: string, articleSlug: string) =>
    roadmapFetch(`/me/communities/${enc(slug)}/articles/${enc(articleSlug)}`, { method: 'DELETE' }) as Promise<unknown>,
  flagForReview: (slug: string, articleSlug: string) =>
    roadmapFetch(`/me/communities/${enc(slug)}/articles/${enc(articleSlug)}/review-flag`, { method: 'POST', body: '{}' }) as Promise<unknown>,
  reviewArticle: (slug: string, articleSlug: string, note?: string) =>
    roadmapFetch(`/me/communities/${enc(slug)}/articles/${enc(articleSlug)}/review`, { method: 'POST', body: JSON.stringify({ note }) }) as Promise<unknown>,
  reviewQueue: (slug: string) => roadmapFetch(`/me/communities/${enc(slug)}/review-queue`) as Promise<{ items: CommunityArticle[] }>,
  setMemberRole: (slug: string, memberRef: string, role: 'member' | 'steward') =>
    roadmapFetch(`/me/communities/${enc(slug)}/members/${enc(memberRef)}`, { method: 'PATCH', body: JSON.stringify({ role }) }) as Promise<unknown>,
  removeMember: (slug: string, memberRef: string) =>
    roadmapFetch(`/me/communities/${enc(slug)}/members/${enc(memberRef)}`, { method: 'DELETE' }) as Promise<unknown>,
}

export const learningPathApi = {
  list: (cursor?: string) => roadmapFetch(`/learning-paths?limit=50${cursor ? `&cursor=${enc(cursor)}` : ''}`) as Promise<{ items: LearningPath[]; nextCursor?: string | null }>,
  get: (slug: string) => roadmapFetch(`/learning-paths/${enc(slug)}`) as Promise<{ path: LearningPath }>,
  mine: () => roadmapFetch('/me/learning-paths') as Promise<{ items: LearningPath[] }>,
  getAuthed: (slug: string) => roadmapFetch(`/me/learning-paths/${enc(slug)}`) as Promise<{ path: LearningPath }>,
  create: (input: { title: string; slug?: string; description?: string }) =>
    roadmapFetch('/me/learning-paths', { method: 'POST', body: JSON.stringify(input) }) as Promise<{ path: LearningPath }>,
  update: (slugOrId: string, input: { title?: string; description?: string; status?: 'draft' | 'published' | 'archived' }) =>
    roadmapFetch(`/me/learning-paths/${enc(slugOrId)}`, { method: 'PATCH', body: JSON.stringify(input) }) as Promise<{ path: LearningPath }>,
  addItem: (slugOrId: string, input: { articleSlug: string; note?: string; position?: number }) =>
    roadmapFetch(`/me/learning-paths/${enc(slugOrId)}/items`, { method: 'POST', body: JSON.stringify(input) }) as Promise<{ path: LearningPath }>,
  removeItem: (slugOrId: string, articleSlug: string) =>
    roadmapFetch(`/me/learning-paths/${enc(slugOrId)}/items/${enc(articleSlug)}`, { method: 'DELETE' }) as Promise<{ path: LearningPath }>,
  reorder: (slugOrId: string, articleSlugs: string[]) =>
    roadmapFetch(`/me/learning-paths/${enc(slugOrId)}/items`, { method: 'PATCH', body: JSON.stringify({ articleSlugs }) }) as Promise<{ path: LearningPath }>,
  setProgress: (slugOrId: string, articleSlug: string, completed: boolean) =>
    roadmapFetch(`/me/learning-paths/${enc(slugOrId)}/progress/${enc(articleSlug)}`, { method: completed ? 'POST' : 'DELETE', body: completed ? '{}' : undefined }) as Promise<{ path: LearningPath }>,
}

export const governanceApi = {
  list: (status?: string, cursor?: string) =>
    roadmapFetch(`/governance/proposals?limit=50${status ? `&status=${enc(status)}` : ''}${cursor ? `&cursor=${enc(cursor)}` : ''}`) as Promise<{ items: GovernanceProposal[]; nextCursor?: string | null }>,
  get: (id: string) => roadmapFetch(`/governance/proposals/${enc(id)}`) as Promise<{ proposal: GovernanceProposal }>,
  getAuthed: (id: string) => roadmapFetch(`/me/governance/proposals/${enc(id)}`) as Promise<{ proposal: GovernanceProposal }>,
  mine: () => roadmapFetch('/me/governance/proposals') as Promise<{ items: GovernanceProposal[] }>,
  create: (input: { title: string; body: string; category?: string; closesAt: string; quorum?: number; passThreshold?: number }) =>
    roadmapFetch('/me/governance/proposals', { method: 'POST', body: JSON.stringify(input) }) as Promise<{ proposal: GovernanceProposal }>,
  vote: (id: string, choice: 'for' | 'against' | 'abstain') =>
    roadmapFetch(`/me/governance/proposals/${enc(id)}/votes`, { method: 'POST', body: JSON.stringify({ choice }) }) as Promise<{ proposal: GovernanceProposal }>,
  withdraw: (id: string) =>
    roadmapFetch(`/me/governance/proposals/${enc(id)}/withdraw`, { method: 'POST', body: '{}' }) as Promise<{ proposal: GovernanceProposal }>,
  close: (id: string) =>
    roadmapFetch(`/me/governance/proposals/${enc(id)}/close`, { method: 'POST', body: '{}' }) as Promise<{ proposal: GovernanceProposal; closed: boolean }>,
}
