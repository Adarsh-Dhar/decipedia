import { badRequest, isValidSlug, notFound, optionalParam, parseLimit } from '../http.mjs'

const SORTS = ['updated', 'reading', 'revisions']

export function match(method, segments) {
  if (method !== 'GET') return null
  if (segments[0] === 'topics' && segments.length === 1) return { name: 'list' }
  if (segments[0] === 'topics' && segments[2] === 'articles' && segments.length === 3) {
    return { name: 'articles', slug: segments[1] }
  }
  if (segments[0] === 'topics' && segments.length === 2) return { name: 'detail', slug: segments[1] }
  return null
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx
  if (matched.name === 'list') {
    return {
      status: 200,
      body: await services.topics.list({
        q: optionalParam(searchParams, 'q'),
        cursor: optionalParam(searchParams, 'cursor', 2048),
        limit: parseLimit(searchParams),
      }),
    }
  }
  const slug = decodeURIComponent(matched.slug)
  if (!isValidSlug(slug)) throw notFound('The requested topic does not exist.')
  if (matched.name === 'detail') {
    const result = await services.topics.getBySlug(slug)
    if (!result) throw notFound('The requested topic does not exist.')
    return { status: 200, body: result }
  }
  const sort = optionalParam(searchParams, 'sort', 20) || 'updated'
  if (!SORTS.includes(sort)) throw badRequest('sort must be one of: updated, reading, revisions.')
  return {
    status: 200,
    body: await services.topics.listArticles(slug, {
      sort,
      cursor: optionalParam(searchParams, 'cursor', 2048),
      limit: parseLimit(searchParams),
    }),
  }
}
