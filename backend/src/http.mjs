export class HttpError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export function badRequest(message = 'The request parameters are invalid.') {
  return new HttpError(400, 'INVALID_REQUEST', message)
}

export function unauthorized(message = 'A valid bearer token is required.') {
  return new HttpError(401, 'UNAUTHORIZED', message)
}

export function forbidden(message = 'The request is not allowed.') {
  return new HttpError(403, 'FORBIDDEN', message)
}

export function notFound(message = 'The requested resource does not exist.') {
  return new HttpError(404, 'NOT_FOUND', message)
}

export function conflict(message = 'The request conflicts with the current resource state.') {
  return new HttpError(409, 'CONFLICT', message)
}

export function tooManyRequests(message = 'Too many requests. Try again later.') {
  return new HttpError(429, 'RATE_LIMITED', message)
}

export function serviceUnavailable(message = 'The content service is unavailable.') {
  return new HttpError(503, 'SERVICE_UNAVAILABLE', message)
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,158}[a-z0-9]$|^[a-z0-9]$/

export function isValidSlug(value) {
  return typeof value === 'string' && SLUG_PATTERN.test(value)
}

export function parseLimit(searchParams, fallback = 20, max = 100) {
  const raw = searchParams.get('limit')
  if (raw === null || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > max) throw badRequest('limit must be an integer between 1 and 100.')
  return value
}

export function optionalParam(searchParams, name, maxLength = 200) {
  const value = searchParams.get(name)
  if (value === null || value.trim() === '') return undefined
  const trimmed = value.trim()
  if (trimmed.length > maxLength) throw badRequest(`${name} is too long.`)
  return trimmed
}

export function readJsonBody(request, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let data = ''
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(badRequest('The request body is too large.'))
        request.destroy()
        return
      }
      data += chunk
    })
    request.on('end', () => {
      if (!data) return resolve({})
      try {
        const parsed = JSON.parse(data)
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(badRequest('The request body must be a JSON object.'))
          return
        }
        resolve(parsed)
      } catch {
        reject(badRequest('The request body must contain valid JSON.'))
      }
    })
    request.on('error', reject)
  })
}

export function iso(value) {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export function readingTimeMinutes(markdown) {
  const words = String(markdown || '').trim().split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.ceil(words / 220))
}
