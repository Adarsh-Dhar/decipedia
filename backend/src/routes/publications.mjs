import { badRequest, readJsonBody, serviceUnavailable } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function match(method, segments) {
  if (segments[0] !== 'publications') return null
  if (method === 'POST' && segments[1] === 'prepare' && segments.length === 2) return { name: 'prepare' }
  if (method === 'GET' && segments.length === 2) return { name: 'status', publicationId: segments[1] }
  if (method === 'POST' && segments[2] === 'submission' && segments.length === 3) {
    return { name: 'submit', publicationId: segments[1] }
  }
  return null
}

function publicationId(raw) {
  let id
  try { id = decodeURIComponent(raw) } catch { throw badRequest('publicationId is invalid.') }
  if (!UUID_PATTERN.test(id)) throw badRequest('publicationId is invalid.')
  return id
}

export async function handle(ctx, matched) {
  const { services, identity } = ctx
  if (!services.publications) throw serviceUnavailable('The publication workflow is not configured.')
  if (matched.name === 'prepare') {
    const body = await readJsonBody(ctx.request, 1_000_000)
    return { status: 201, body: await services.publications.prepare({ userId: identity.userId, input: body }) }
  }
  const id = publicationId(matched.publicationId)
  if (matched.name === 'submit') {
    const body = await readJsonBody(ctx.request)
    return { status: 200, body: await services.publications.submit({ userId: identity.userId, publicationId: id, input: body }) }
  }
  return { status: 200, body: await services.publications.status({ userId: identity.userId, publicationId: id }) }
}
