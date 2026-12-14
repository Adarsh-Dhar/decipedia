import { badRequest, isValidSlug, notFound, optionalParam, parseLimit } from '../http.mjs'

// Authenticated developer API under /v1/public/*. Every route declares the
// API-key scope it requires; app.mjs enforces scope + rate limit before
// dispatching here.

export function match(method, segments) {
  if (segments[0] !== 'public') return null
  const rest = segments.slice(1)
  if (method === 'GET' && rest[0] === 'articles' && rest.length === 1) {
    return { name: 'articles', requiredScope: 'read:articles' }
  }
  if (method === 'GET' && rest[0] === 'articles' && rest[2] === 'export' && rest.length === 3) {
    return { name: 'articleExport', slug: rest[1], requiredScope: 'export:content' }
  }
  if (method === 'GET' && rest[0] === 'articles' && rest[2] === 'provenance' && rest.length === 3) {
    return { name: 'articleProvenance', slug: rest[1], requiredScope: 'read:provenance' }
  }
  if (method === 'GET' && rest[0] === 'articles' && rest.length === 2) {
    return { name: 'article', slug: rest[1], requiredScope: 'read:articles' }
  }
  if (method === 'GET' && rest[0] === 'topics' && rest.length === 1) {
    return { name: 'topics', requiredScope: 'read:topics' }
  }
  if (method === 'GET' && rest[0] === 'topics' && rest.length === 2) {
    return { name: 'topic', slug: rest[1], requiredScope: 'read:topics' }
  }
  if (method === 'GET' && rest[0] === 'search' && rest.length === 1) {
    return { name: 'search', requiredScope: 'read:search' }
  }
  if (method === 'GET' && rest[0] === 'knowledge-graph' && rest.length === 1) {
    return { name: 'knowledgeGraph', requiredScope: 'read:articles' }
  }
  return null
}

const SORTS = ['updated', 'reading', 'revisions']

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx

  if (matched.name === 'articles') {
    const sort = optionalParam(searchParams, 'sort', 20) || 'updated'
    if (!SORTS.includes(sort)) throw badRequest('sort must be one of: updated, reading, revisions.')
    return {
      status: 200,
      body: await services.articles.list({
        q: optionalParam(searchParams, 'q'),
        topic: optionalParam(searchParams, 'topic', 120),
        tag: optionalParam(searchParams, 'tag', 80),
        author: optionalParam(searchParams, 'author', 80),
        language: optionalParam(searchParams, 'language', 12),
        sort,
        cursor: optionalParam(searchParams, 'cursor', 2048),
        limit: parseLimit(searchParams),
      }),
    }
  }

  const slug = matched.slug ? decodeURIComponent(matched.slug) : null
  if (slug && !isValidSlug(slug)) throw notFound('The requested resource does not exist.')

  if (matched.name === 'article') {
    const article = await services.articles.getBySlug(slug)
    if (!article) throw notFound('The requested article does not exist.')
    return { status: 200, body: { article } }
  }

  if (matched.name === 'articleExport') {
    const result = await services.exports.exportArticle(slug, searchParams.get('format') || 'json')
    return {
      status: 200,
      headers: {
        'Content-Disposition': `attachment; filename="${result.filename}"`,
      },
      raw: { contentType: result.contentType, content: result.body },
    }
  }

  if (matched.name === 'articleProvenance') {
    return { status: 200, body: await services.provenance.getBySlug(slug) }
  }

  if (matched.name === 'topics') {
    return {
      status: 200,
      body: await services.topics.list({
        q: optionalParam(searchParams, 'q'),
        cursor: optionalParam(searchParams, 'cursor', 2048),
        limit: parseLimit(searchParams),
      }),
    }
  }

  if (matched.name === 'topic') {
    const result = await services.topics.getBySlug(slug)
    if (!result) throw notFound('The requested topic does not exist.')
    return { status: 200, body: result }
  }

  if (matched.name === 'search') {
    const mode = optionalParam(searchParams, 'mode', 20) || 'lexical'
    const type = optionalParam(searchParams, 'type', 20) || 'all'
    if (mode === 'semantic') {
      return {
        status: 200,
        body: await services.search.semanticQuery({
          q: searchParams.get('q') || '',
          limit: parseLimit(searchParams),
        }),
      }
    }
    if (mode !== 'lexical') throw badRequest("mode must be 'lexical' or 'semantic'.")
    return {
      status: 200,
      body: await services.search.query({
        q: searchParams.get('q') || '',
        type,
        cursor: optionalParam(searchParams, 'cursor', 2048),
        limit: parseLimit(searchParams),
      }),
    }
  }

  // knowledgeGraph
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
