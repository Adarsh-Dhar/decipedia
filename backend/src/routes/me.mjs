import { badRequest, notFound, parseLimit, readJsonBody } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function match(method, segments) {
  if (segments[0] !== 'me') return null
  if (method === 'GET' && segments[1] === 'contributions' && segments.length === 2) return { name: 'contributions' }
  if (method === 'GET' && segments[1] === 'notifications' && segments.length === 2) return { name: 'notifications' }
  if (method === 'PATCH' && segments[1] === 'notifications' && segments.length === 3) {
    return { name: 'markNotification', notificationId: segments[2] }
  }
  if (method === 'POST' && segments[1] === 'notifications' && segments[2] === 'read-all' && segments.length === 3) {
    return { name: 'markAllNotifications' }
  }
  return null
}

function notificationId(raw) {
  let id
  try { id = decodeURIComponent(raw) } catch { throw notFound('The requested notification does not exist.') }
  if (!UUID_PATTERN.test(id)) throw notFound('The requested notification does not exist.')
  return id
}

export async function handle(ctx, matched) {
  const { services, searchParams, identity } = ctx
  const userId = identity.userId

  if (matched.name === 'contributions') {
    const contributor = await services.contributors.getByAuthUserId(userId)
    if (!contributor) return { status: 200, body: { items: [], nextCursor: null, total: 0 } }
    return {
      status: 200,
      body: await services.activity.listContributions(contributor.id, {
        cursor: ctx.searchParams.get('cursor') || undefined,
        limit: parseLimit(searchParams),
      }),
    }
  }

  if (matched.name === 'notifications') {
    const unreadRaw = searchParams.get('unreadOnly')
    const unreadOnly = unreadRaw === 'true' || unreadRaw === '1'
    return {
      status: 200,
      body: await services.notifications.list(userId, {
        unreadOnly,
        cursor: searchParams.get('cursor') || undefined,
        limit: parseLimit(searchParams),
      }),
    }
  }

  if (matched.name === 'markNotification') {
    const body = await readJsonBody(ctx.request)
    if (typeof body.read !== 'boolean') throw badRequest('read must be a boolean.')
    return {
      status: 200,
      body: await services.notifications.markRead(userId, notificationId(matched.notificationId), body.read),
    }
  }

  return { status: 200, body: await services.notifications.markAllRead(userId) }
}
