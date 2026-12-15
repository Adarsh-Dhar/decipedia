import { badRequest, isValidSlug, notFound, optionalParam, parseLimit, readJsonBody } from '../http.mjs'

export function match(method, segments) {
  if (segments[0] === 'transparency' && segments.length === 1 && method === 'GET') {
    return { name: 'platformTransparency' }
  }
  if (segments[0] === 'archive' && segments.length === 1 && method === 'GET') {
    return { name: 'archiveStatus' }
  }
  if (segments[0] === 'archive' && segments[1] === 'snapshots' && segments.length === 3 && method === 'GET') {
    return { name: 'archiveSnapshotByHash', hash: segments[2] }
  }
  if (segments[0] === 'analytics' && segments.length === 1 && method === 'GET') {
    return { name: 'platformAnalytics' }
  }
  if (segments[0] !== 'articles' || segments.length < 3) return null
  const slug = segments[1]
  const action = segments[2]
  if (method === 'GET' && action === 'claims' && segments.length === 3) return { name: 'articleClaims', slug }
  if (method === 'GET' && action === 'claims' && segments.length === 4) return { name: 'articleClaim', slug, claimId: segments[3] }
  if (method === 'GET' && action === 'claims' && segments.length === 5 && segments[4] === 'sources') {
    return { name: 'claimSources', slug, claimId: segments[3] }
  }
  if (method === 'GET' && action === 'claims' && segments.length === 5 && segments[4] === 'assessment-history') {
    return { name: 'claimAssessmentHistory', slug, claimId: segments[3] }
  }
  if (method === 'GET' && action === 'archive' && segments.length === 3) return { name: 'articleArchive', slug }
  if (method === 'GET' && action === 'archive' && segments.length === 4) return { name: 'articleArchiveSnapshot', slug, revisionRef: segments[3] }
  if (method === 'GET' && action === 'transparency' && segments.length === 3) return { name: 'articleTransparency', slug }
  if (method === 'GET' && action === 'analytics' && segments.length === 3) return { name: 'articleAnalytics', slug }
  if (method === 'GET' && action === 'translations' && segments.length === 3) return { name: 'articleTranslations', slug }
  if (method === 'GET' && action === 'translation-proposals' && segments.length === 3) return { name: 'articleTranslationProposals', slug }
  if (method === 'POST' && action === 'view' && segments.length === 3) return { name: 'articleView', slug }
  if (method === 'POST' && action === 'engagement' && segments.length === 3) return { name: 'articleEngagement', slug }
  return null
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx

  if (matched.name === 'platformTransparency') {
    return { status: 200, body: await services.transparency.platformIndex({ limit: parseLimit(searchParams, 500, 2000) }) }
  }
  if (matched.name === 'archiveStatus') {
    return { status: 200, body: await services.archive.status() }
  }
  if (matched.name === 'archiveSnapshotByHash') {
    return { status: 200, body: await services.archive.snapshotByHash(decodeURIComponent(matched.hash)) }
  }
  if (matched.name === 'platformAnalytics') {
    const days = Number(searchParams.get('days')) || 30
    return { status: 200, body: await services.analytics.platformStats({ days, limit: parseLimit(searchParams, 20, 100) }) }
  }

  const slug = decodeURIComponent(matched.slug)
  if (!isValidSlug(slug)) throw notFound('The requested article does not exist.')

  if (matched.name === 'articleClaims') {
    return {
      status: 200,
      body: await services.claims.listForArticle(slug, {
        revision: optionalParam(searchParams, 'revision', 160),
        status: optionalParam(searchParams, 'status', 20),
      }),
    }
  }
  if (matched.name === 'articleClaim') {
    return { status: 200, body: await services.claims.get(slug, decodeURIComponent(matched.claimId)) }
  }
  if (matched.name === 'claimSources') {
    return { status: 200, body: await services.claims.listSources(slug, decodeURIComponent(matched.claimId)) }
  }
  if (matched.name === 'claimAssessmentHistory') {
    return { status: 200, body: await services.claims.assessmentHistory(slug, decodeURIComponent(matched.claimId)) }
  }
  if (matched.name === 'articleTransparency') {
    return { status: 200, body: await services.transparency.getForArticle(slug) }
  }
  if (matched.name === 'articleArchive') {
    return { status: 200, body: await services.archive.listForArticle(slug) }
  }
  if (matched.name === 'articleArchiveSnapshot') {
    return { status: 200, body: await services.archive.snapshot(slug, decodeURIComponent(matched.revisionRef)) }
  }
  if (matched.name === 'articleAnalytics') {
    return {
      status: 200,
      body: await services.analytics.statsForArticle(slug, { days: Number(searchParams.get('days')) || 30 }),
    }
  }
  if (matched.name === 'articleTranslations') {
    return { status: 200, body: await services.translations.listForArticle(slug) }
  }
  if (matched.name === 'articleTranslationProposals') {
    return { status: 200, body: await services.translations.proposalHistory(slug) }
  }
  if (matched.name === 'articleView') {
    return {
      status: 200,
      body: await services.analytics.recordView(slug, { request: ctx.request, ownerAddress: ctx.identity?.walletAddress }),
    }
  }
  if (matched.name === 'articleEngagement') {
    const body = await readJsonBody(ctx.request).catch(() => ({}))
    const event = typeof body?.event === 'string' ? body.event : ''
    if (!event) throw badRequest('event is required.')
    return {
      status: 200,
      body: await services.analytics.recordEngagement(slug, { event, request: ctx.request, ownerAddress: ctx.identity?.walletAddress }),
    }
  }
  return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'The requested API route does not exist.' } } }
}
