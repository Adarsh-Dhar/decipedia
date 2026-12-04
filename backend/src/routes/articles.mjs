import { badRequest, isValidSlug, notFound, optionalParam, parseLimit } from '../http.mjs'

const SORTS = ['updated', 'reading', 'revisions']

export function match(method, segments) {
  if (method !== 'GET') return null
  if (segments[0] === 'articles' && segments.length === 1) return { name: 'list' }
  if (segments[0] === 'articles' && segments.length === 2) return { name: 'detail', slug: segments[1] }
  return null
}

function listQuery(searchParams) {
  const sort = optionalParam(searchParams, 'sort', 20) || 'updated'
  if (!SORTS.includes(sort)) throw badRequest('sort must be one of: updated, reading, revisions.')
  return {
    q: optionalParam(searchParams, 'q'),
    topic: optionalParam(searchParams, 'topic', 120),
    tag: optionalParam(searchParams, 'tag', 80),
    author: optionalParam(searchParams, 'author', 80),
    sort,
    cursor: optionalParam(searchParams, 'cursor', 2048),
    limit: parseLimit(searchParams),
  }
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx
  if (matched.name === 'list') {
    return { status: 200, body: await services.articles.list(listQuery(searchParams)) }
  }
  const slug = decodeURIComponent(matched.slug)
  if (!isValidSlug(slug)) throw notFound('The requested article does not exist.')
  const article = await services.articles.getBySlug(slug)
  if (!article) throw notFound('The requested article does not exist.')
  return { status: 200, body: { article } }
}
