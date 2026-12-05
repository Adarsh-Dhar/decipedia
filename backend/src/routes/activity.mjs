import { badRequest, optionalParam, parseLimit } from '../http.mjs'

const EVENT_TYPES = ['article-created', 'article-updated', 'revision-published']

export function match(method, segments) {
  if (method !== 'GET') return null
  if (segments[0] === 'activity' && segments.length === 1) return { name: 'list' }
  return null
}

export async function handle(ctx) {
  const { services, searchParams } = ctx
  const type = optionalParam(searchParams, 'type', 40)
  if (type && !EVENT_TYPES.includes(type)) throw badRequest('type must be one of: article-created, article-updated, revision-published.')
  return {
    status: 200,
    body: await services.activity.list({
      type,
      actorUsername: optionalParam(searchParams, 'actor', 80),
      articleSlug: optionalParam(searchParams, 'articleSlug', 160),
      cursor: optionalParam(searchParams, 'cursor', 2048),
      limit: parseLimit(searchParams),
    }),
  }
}
