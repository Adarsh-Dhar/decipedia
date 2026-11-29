import { afterEach, describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { assertSameOriginMutation } from '@/lib/auth/request-security'

function request(headers: Record<string, string> = {}) {
  return new NextRequest('https://app.example/api/content', {
    method: 'POST',
    headers: { origin: 'https://app.example', 'content-type': 'application/json', ...headers },
  })
}

process.env.APP_ORIGIN = 'https://app.example'

afterEach(() => { process.env.APP_ORIGIN = 'https://app.example' })

describe('assertSameOriginMutation', () => {
  it('allows a same-origin JSON mutation', () => {
    expect(() => assertSameOriginMutation(request({ 'sec-fetch-site': 'same-origin' }))).not.toThrow()
  })

  it('rejects a missing origin', () => {
    expect(() => assertSameOriginMutation(request({ origin: '' }))).toThrowError(/Origin header is required/)
  })

  it('rejects cross-origin requests', () => {
    expect(() => assertSameOriginMutation(request({ origin: 'https://attacker.example' }))).toThrowError(/Cross-origin/)
  })

  it('rejects cross-site fetch metadata', () => {
    expect(() => assertSameOriginMutation(request({ 'sec-fetch-site': 'cross-site' }))).toThrowError(/Cross-site/)
  })

  it('rejects non-JSON mutation bodies', () => {
    expect(() => assertSameOriginMutation(request({ 'content-type': 'text/plain' }))).toThrowError(/application\/json/)
  })

  it('rejects mutations when APP_ORIGIN is not configured', () => {
    delete process.env.APP_ORIGIN
    expect(() => assertSameOriginMutation(request())).toThrowError(/APP_ORIGIN is not configured/)
  })
})
