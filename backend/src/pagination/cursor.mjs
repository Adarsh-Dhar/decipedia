import { badRequest } from '../http.mjs'

const VERSION = 1

export function encodeCursor(payload) {
  return Buffer.from(JSON.stringify({ cv: VERSION, ...payload }), 'utf8').toString('base64url')
}

export function decodeCursor(raw, kind) {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw !== 'string' || raw.length > 2048) throw badRequest('The cursor is invalid.')
  let payload
  try {
    payload = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    throw badRequest('The cursor is invalid.')
  }
  if (!payload || typeof payload !== 'object' || payload.cv !== VERSION || payload.k !== kind) {
    throw badRequest('The cursor is invalid or incompatible with this endpoint.')
  }
  return payload
}
