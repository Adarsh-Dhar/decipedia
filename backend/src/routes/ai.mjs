import { badRequest, isValidSlug, notFound, optionalParam, parseLimit } from '../http.mjs'

export function match(method, segments) {
  if (method === 'GET' && segments[0] === 'knowledge-gaps' && segments.length === 1) {
    return { name: 'knowledgeGaps' }
  }
  if (method !== 'GET' || segments[0] !== 'articles' || segments.length !== 4) return null
  const slug = segments[1]
  if (segments[2] !== 'ai') return null
  const action = segments[3]
  if (['summary', 'quality', 'duplicates', 'claims-detect', 'assistant', 'citation-suggestions'].includes(action)) {
    return { name: `ai-${action}`, slug }
  }
  return null
}

export async function handle(ctx, matched) {
  const { services, searchParams } = ctx
  if (matched.name === 'knowledgeGaps') {
    return { status: 200, body: await services.ai.knowledgeGaps({ limit: parseLimit(searchParams, 50, 200) }) }
  }
  const slug = decodeURIComponent(matched.slug)
  if (!isValidSlug(slug)) throw notFound('The requested article does not exist.')
  if (matched.name === 'ai-summary') return { status: 200, body: await services.ai.summarize(slug) }
  if (matched.name === 'ai-quality') return { status: 200, body: await services.ai.qualityCheck(slug) }
  if (matched.name === 'ai-duplicates') {
    return { status: 200, body: await services.ai.findDuplicates(slug, { limit: parseLimit(searchParams, 5, 20) }) }
  }
  if (matched.name === 'ai-claims-detect') return { status: 200, body: await services.ai.detectClaims(slug) }
  if (matched.name === 'ai-assistant') {
    const question = optionalParam(searchParams, 'q', 500)
    if (!question) throw badRequest('q is required.')
    return { status: 200, body: await services.ai.assistant(slug, { question }) }
  }
  if (matched.name === 'ai-citation-suggestions') {
    return {
      status: 200,
      body: await services.ai.citationSuggestions(slug, {
        text: optionalParam(searchParams, 'text', 200000),
        limit: parseLimit(searchParams, 10, 50),
      }),
    }
  }
  return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'The requested API route does not exist.' } } }
}
