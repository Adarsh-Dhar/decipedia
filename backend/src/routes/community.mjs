import { isValidSlug, notFound, parseLimit } from '../http.mjs'

export function match(method, segments) {
  if (method !== 'GET') return null
  if (segments[0] === 'articles' && segments[2] === 'reviews' && segments.length === 3) {
    return { name: 'articleReviews', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'sources' && segments.length === 3) {
    return { name: 'articleSources', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'discussions' && segments.length === 3) {
    return { name: 'articleDiscussions', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'relations' && segments.length === 3) {
    return { name: 'articleRelations', slug: segments[1] }
  }
  if (segments[0] === 'knowledge-graph' && segments.length === 1) {
    return { name: 'knowledgeGraph' }
  }
  return null
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx
  if (matched.name === 'knowledgeGraph') {
    return {
      status: 200,
      body: await services.relationships.graph({
        articleSlug: searchParams.get('article') || undefined,
        depth: searchParams.get('depth') || undefined,
        limit: searchParams.get('limit') || undefined,
      }),
    }
  }
  const slug = decodeURIComponent(matched.slug)
  if (!isValidSlug(slug)) throw notFound('The requested article does not exist.')
  const options = { cursor: searchParams.get('cursor') || undefined, limit: parseLimit(searchParams) }

  if (matched.name === 'articleReviews') {
    return { status: 200, body: await services.reviews.listForArticle(slug) }
  }
  if (matched.name === 'articleSources') {
    return { status: 200, body: await services.references.listForArticle(slug) }
  }
  if (matched.name === 'articleDiscussions') {
    return { status: 200, body: await services.discussions.listForArticle(slug, options) }
  }
  if (matched.name === 'articleRelations') {
    return { status: 200, body: await services.relationships.listForArticle(slug) }
  }
  return { status: 200, body: await services.discussions.listForArticle(slug, options) }
}
