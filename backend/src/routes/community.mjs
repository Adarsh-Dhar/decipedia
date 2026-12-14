import { isValidSlug, notFound, parseLimit } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function match(method, segments) {
  if (method !== 'GET') return null
  if (segments[0] === 'articles' && segments[2] === 'reviews' && segments.length === 3) {
    return { name: 'articleReviews', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'sources' && segments.length === 3) {
    return { name: 'articleSources', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'sources' && segments[3] === 'history' && segments.length === 4) {
    return { name: 'articleSourceHistory', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'provenance' && segments.length === 3) {
    return { name: 'articleProvenance', slug: segments[1] }
  }
  if (segments[0] === 'shared' && segments[1] === 'bookmark-collections' && segments.length === 3) {
    return { name: 'sharedBookmarkCollection', token: segments[2] }
  }
  if (segments[0] === 'articles' && segments[2] === 'discussions' && segments.length === 3) {
    return { name: 'articleDiscussions', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'relations' && segments.length === 3) {
    return { name: 'articleRelations', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'proposals' && segments.length === 3) {
    return { name: 'articleProposals', slug: segments[1] }
  }
  if (segments[0] === 'articles' && segments[2] === 'disputes' && segments.length === 3) {
    return { name: 'articleDisputes', slug: segments[1] }
  }
  if (segments[0] === 'knowledge-graph' && segments.length === 1) {
    return { name: 'knowledgeGraph' }
  }
  return null
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx
  if (matched.name === 'knowledgeGraph') {
    const graph = await services.relationships.graph({
      articleSlug: searchParams.get('article') || undefined,
      depth: searchParams.get('depth') || undefined,
      limit: searchParams.get('limit') || undefined,
    })
    if (searchParams.get('entities') === 'true' || searchParams.get('entities') === '1') {
      graph.entities = await services.entities.graph({ limit: searchParams.get('limit') || undefined })
    }
    return { status: 200, body: graph }
  }
  const slug = decodeURIComponent(matched.slug)
  if (!isValidSlug(slug)) throw notFound('The requested article does not exist.')
  const options = { cursor: searchParams.get('cursor') || undefined, limit: parseLimit(searchParams) }

  if (matched.name === 'articleReviews') {
    return { status: 200, body: await services.reviews.listForArticle(slug) }
  }
  if (matched.name === 'articleSources') {
    const revision = searchParams.get('revision') || undefined
    const revisionNumber = searchParams.get('revisionNumber')
    const numericRevision = revisionNumber ?? (revision && /^\d+$/.test(revision) ? revision : undefined)
    return {
      status: 200,
      body: await services.references.listForArticle(slug, {
        revisionId: revision && UUID_PATTERN.test(revision) ? revision : null,
        revisionNumber: numericRevision ? Number(numericRevision) : null,
      }),
    }
  }
  if (matched.name === 'articleSourceHistory') {
    return {
      status: 200,
      body: await services.references.listHistoryForArticle(slug, { limit: parseLimit(searchParams, 200, 500) }),
    }
  }
  if (matched.name === 'articleProvenance') {
    return { status: 200, body: await services.provenance.getBySlug(slug) }
  }
  if (matched.name === 'sharedBookmarkCollection') {
    return {
      status: 200,
      body: await services.account.getSharedBookmarkCollection(decodeURIComponent(matched.token)),
    }
  }
  if (matched.name === 'articleDiscussions') {
    return { status: 200, body: await services.discussions.listForArticle(slug, options) }
  }
  if (matched.name === 'articleRelations') {
    return { status: 200, body: await services.relationships.listForArticle(slug) }
  }
  if (matched.name === 'articleProposals') {
    return { status: 200, body: await services.proposals.listForArticle(slug) }
  }
  if (matched.name === 'articleDisputes') {
    return { status: 200, body: await services.disputes.listForArticle(slug) }
  }
  return { status: 200, body: await services.discussions.listForArticle(slug, options) }
}
