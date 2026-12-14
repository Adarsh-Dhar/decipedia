import { isValidSlug, notFound, optionalParam, parseLimit } from '../http.mjs'

const ENTITY_TYPES = ['concept', 'person', 'organization', 'event']

export function match(method, segments) {
  if (method !== 'GET') return null
  if (segments[0] === 'entities' && segments.length === 1) return { name: 'list' }
  if (segments[0] === 'entities' && segments.length === 2) return { name: 'detail', slug: segments[1] }
  if (segments[0] === 'entities' && segments[2] === 'articles' && segments.length === 3) {
    return { name: 'articles', slug: segments[1] }
  }
  if (segments[0] === 'entities' && segments[2] === 'relations' && segments.length === 3) {
    return { name: 'relations', slug: segments[1] }
  }
  return null
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx
  if (matched.name === 'list') {
    const type = optionalParam(searchParams, 'type', 20)
    if (type && !ENTITY_TYPES.includes(type)) {
      throw notFound('The requested entity type does not exist.')
    }
    return {
      status: 200,
      body: await services.entities.list({
        type,
        q: optionalParam(searchParams, 'q', 200),
        cursor: optionalParam(searchParams, 'cursor', 2048),
        limit: parseLimit(searchParams),
      }),
    }
  }
  const slug = decodeURIComponent(matched.slug)
  if (!isValidSlug(slug)) throw notFound('The requested entity does not exist.')
  if (matched.name === 'articles') {
    const detail = await services.entities.get(slug)
    return { status: 200, body: { items: detail.articles } }
  }
  if (matched.name === 'relations') {
    const detail = await services.entities.get(slug)
    return { status: 200, body: { items: detail.relations } }
  }
  return { status: 200, body: await services.entities.get(slug) }
}
