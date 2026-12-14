import { isValidSlug, notFound, parseLimit } from '../http.mjs'

// Public read endpoints for subject communities, learning paths and editorial
// governance. All writes live under /v1/me/* (see routes/me.mjs).

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function match(method, segments) {
  if (method !== 'GET') return null

  if (segments[0] === 'communities' && segments.length === 1) return { name: 'listCommunities' }
  if (segments[0] === 'communities' && segments.length === 2) return { name: 'getCommunity', slug: segments[1] }
  if (segments[0] === 'communities' && segments[2] === 'articles' && segments.length === 3) {
    return { name: 'communityArticles', slug: segments[1] }
  }
  if (segments[0] === 'communities' && segments[2] === 'members' && segments.length === 3) {
    return { name: 'communityMembers', slug: segments[1] }
  }

  if (segments[0] === 'learning-paths' && segments.length === 1) return { name: 'listLearningPaths' }
  if (segments[0] === 'learning-paths' && segments.length === 2) return { name: 'getLearningPath', slug: segments[1] }

  if (segments[0] === 'governance' && segments[1] === 'proposals' && segments.length === 2) {
    return { name: 'listGovernanceProposals' }
  }
  if (segments[0] === 'governance' && segments[1] === 'proposals' && segments.length === 3) {
    return { name: 'getGovernanceProposal', id: segments[2] }
  }

  return null
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx
  const options = { cursor: searchParams.get('cursor') || undefined, limit: parseLimit(searchParams) }

  if (matched.name === 'listCommunities') {
    return { status: 200, body: await services.communities.list(options) }
  }
  if (matched.name === 'getCommunity') {
    const slug = decodeURIComponent(matched.slug)
    if (!isValidSlug(slug) && !UUID_PATTERN.test(slug)) throw notFound('The requested community does not exist.')
    return { status: 200, body: await services.communities.getBySlug(slug) }
  }
  if (matched.name === 'communityArticles') {
    const slug = decodeURIComponent(matched.slug)
    if (!isValidSlug(slug)) throw notFound('The requested community does not exist.')
    return { status: 200, body: await services.communities.listArticles(slug, options) }
  }
  if (matched.name === 'communityMembers') {
    const slug = decodeURIComponent(matched.slug)
    if (!isValidSlug(slug)) throw notFound('The requested community does not exist.')
    return { status: 200, body: await services.communities.members(slug) }
  }

  if (matched.name === 'listLearningPaths') {
    return { status: 200, body: await services.learningPaths.list(options) }
  }
  if (matched.name === 'getLearningPath') {
    const slug = decodeURIComponent(matched.slug)
    if (!isValidSlug(slug) && !UUID_PATTERN.test(slug)) throw notFound('The requested learning path does not exist.')
    return { status: 200, body: await services.learningPaths.getBySlug(slug) }
  }

  if (matched.name === 'listGovernanceProposals') {
    return {
      status: 200,
      body: await services.governance.list({
        ...options,
        status: searchParams.get('status') || undefined,
      }),
    }
  }
  if (matched.name === 'getGovernanceProposal') {
    let id
    try { id = decodeURIComponent(matched.id) } catch { throw notFound('The requested proposal does not exist.') }
    return { status: 200, body: await services.governance.get(id) }
  }

  return { status: 200, body: {} }
}
