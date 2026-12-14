import { badRequest, isValidSlug, notFound, optionalParam, parseLimit } from '../http.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function match(method, segments) {
  if (segments[0] !== 'articles' || segments[2] !== 'revisions') return null
  if (method === 'GET' && segments.length === 3) return { name: 'list', slug: segments[1] }
  if (method === 'GET' && segments.length === 5 && segments[2] === 'revisions' && segments[4] === 'certificate') {
    return { name: 'certificate', slug: segments[1], revisionId: segments[3] }
  }
  if (method === 'GET' && segments.length === 4 && segments[3] !== 'compare') return { name: 'detail', slug: segments[1], revisionId: segments[3] }
  if (method === 'GET' && segments.length === 4 && segments[3] === 'compare') return { name: 'compare', slug: segments[1] }
  return null
}

async function resolveArticleId(ctx, slug) {
  const decoded = decodeURIComponent(slug)
  if (!isValidSlug(decoded)) throw notFound('The requested article does not exist.')
  const article = await getArticleBySlug(ctx.db, decoded)
  if (!article) throw notFound('The requested article does not exist.')
  return article.id
}

function validRevisionId(raw) {
  let id
  try { id = decodeURIComponent(raw) } catch { throw notFound('The requested revision does not exist.') }
  if (!UUID_PATTERN.test(id)) throw notFound('The requested revision does not exist.')
  return id
}

export async function handle(ctx, matched) {
  const { services } = ctx
  const articleId = await resolveArticleId(ctx, matched.slug)

  if (matched.name === 'list') {
    return {
      status: 200,
      body: await services.revisions.list(articleId, {
        cursor: optionalParam(ctx.searchParams, 'cursor', 2048),
        limit: parseLimit(ctx.searchParams),
      }),
    }
  }
  if (matched.name === 'certificate') {
    const certificate = await services.certificates.issueForSlugRevision(
      decodeURIComponent(matched.slug), validRevisionId(matched.revisionId))
    return { status: 200, body: { certificate } }
  }
  if (matched.name === 'detail') {
    const revision = await services.revisions.get(articleId, validRevisionId(matched.revisionId))
    if (!revision) throw notFound('The requested revision does not exist.')
    return { status: 200, body: { revision } }
  }
  const fromRevisionId = ctx.searchParams.get('fromRevisionId')
  const toRevisionId = ctx.searchParams.get('toRevisionId')
  if (!fromRevisionId || !toRevisionId) throw badRequest('fromRevisionId and toRevisionId are required.')
  return {
    status: 200,
    body: await services.revisions.compare(articleId, validRevisionId(fromRevisionId), validRevisionId(toRevisionId)),
  }
}
