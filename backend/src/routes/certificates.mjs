import { notFound } from '../http.mjs'

const CERTIFICATE_ID = /^sha256-[0-9a-f]{64}$/

export function match(method, segments) {
  if (segments[0] !== 'certificates' || segments.length !== 2) return null
  if (method === 'POST' && segments[1] === 'verify') return { name: 'verify' }
  if (method === 'GET') return { name: 'get', certificateId: segments[1] }
  return null
}

export async function handle(ctx, matched) {
  const { services, request } = ctx
  if (matched.name === 'get') {
    const id = decodeURIComponent(matched.certificateId)
    if (!CERTIFICATE_ID.test(id)) throw notFound('The requested certificate does not exist.')
    return { status: 200, body: { certificate: await services.certificates.getByCertificateId(id) } }
  }
  const body = await readJson(request)
  const certificate = body?.certificate ?? body
  return { status: 200, body: await services.certificates.verify(certificate) }
}

async function readJson(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  if (!chunks.length) return null
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return null }
}
