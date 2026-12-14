import { badRequest, optionalParam, parseLimit } from '../http.mjs'

export function match(method, segments) {
  if (method !== 'GET') return null
  if (segments[0] === 'search' && segments.length === 1) return { name: 'search' }
  return null
}

export async function handle(ctx) {
  const { services, searchParams } = ctx
  const type = optionalParam(searchParams, 'type', 20) || 'all'
  const mode = optionalParam(searchParams, 'mode', 20) || 'lexical'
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
