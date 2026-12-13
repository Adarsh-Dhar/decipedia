import { badRequest, notFound, optionalParam, parseLimit } from '../http.mjs'

const SORTS = ['articles', 'revisions', 'contributions', 'recent', 'verified', 'reputation', 'discussion', 'approvalsGiven', 'reviewsReceived', 'reviewsGiven']
const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]{1,80}$/

export function match(method, segments) {
  if (method !== 'GET') return null
  if (segments[0] === 'contributors' && segments[1] === 'by-wallet' && segments.length === 3) {
    return { name: 'byWallet', address: segments[2] }
  }
  if (segments[0] === 'contributors' && segments.length === 1) return { name: 'list' }
  if (segments[0] === 'contributors' && segments[2] === 'articles' && segments.length === 3) {
    return { name: 'articles', username: segments[1] }
  }
  if (segments[0] === 'contributors' && segments[2] === 'activity' && segments.length === 3) {
    return { name: 'activity', username: segments[1] }
  }
  if (segments[0] === 'contributors' && segments[2] === 'expertise' && segments.length === 3) {
    return { name: 'expertise', username: segments[1] }
  }
  if (segments[0] === 'contributors' && segments.length === 2) return { name: 'detail', username: segments[1] }
  return null
}

function validUsername(raw) {
  let username
  try { username = decodeURIComponent(raw) } catch { throw notFound('The requested contributor does not exist.') }
  if (!USERNAME_PATTERN.test(username)) throw notFound('The requested contributor does not exist.')
  return username
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx
  if (matched.name === 'list') {
    const sort = optionalParam(searchParams, 'sort', 20) || 'recent'
    if (!SORTS.includes(sort)) throw badRequest(`sort must be one of: ${SORTS.join(', ')}.`)
    return {
      status: 200,
      body: await services.contributors.list({
        q: optionalParam(searchParams, 'q'),
        sort,
        cursor: optionalParam(searchParams, 'cursor', 2048),
        limit: parseLimit(searchParams),
      }),
    }
  }
  if (matched.name === 'byWallet') {
    const address = decodeURIComponent(matched.address)
    if (address.length < 3 || address.length > 160) throw notFound('The requested contributor does not exist.')
    const result = await services.contributors.getByWallet(address)
    if (!result) throw notFound('The requested contributor does not exist.')
    return { status: 200, body: result }
  }
  const username = validUsername(matched.username)
  if (matched.name === 'articles') {
    return {
      status: 200,
      body: await services.contributors.listArticles(username, {
        cursor: optionalParam(searchParams, 'cursor', 2048),
        limit: parseLimit(searchParams),
      }),
    }
  }
  if (matched.name === 'expertise') {
    return { status: 200, body: await services.contributors.getExpertise(username) }
  }
  if (matched.name === 'activity') {
    return {
      status: 200,
      body: await services.contributors.listActivity(username, {
        cursor: optionalParam(searchParams, 'cursor', 2048),
        limit: parseLimit(searchParams),
      }),
    }
  }
  const result = await services.contributors.getByUsername(username)
  if (!result) throw notFound('The requested contributor does not exist.')
  return { status: 200, body: result }
}
