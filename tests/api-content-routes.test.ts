import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

import { GET, POST } from '../app/api/content/[...segments]/route'

const WALLET = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj'
const SESSION_TOKEN = 'test-session-token'

function makeRequest(path: string, init: ConstructorParameters<typeof NextRequest>[1] = {}) {
  return new NextRequest(`https://app.example/api/content/${path}`, init)
}

function walletRequest(path: string, init: ConstructorParameters<typeof NextRequest>[1] = {}) {
  const headers = new Headers(init.headers)
  headers.set('cookie', `deci_session=${SESSION_TOKEN}`)
  return makeRequest(path, { ...init, headers })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  process.env.BACKEND_API_URL = 'https://api.example.test/v1/'
  process.env.APP_ORIGIN = 'https://app.example'
})

process.env.BACKEND_API_URL = 'https://api.example.test/v1/'
process.env.APP_ORIGIN = 'https://app.example'

describe('content Route Handler authentication boundary', () => {
  it('probes the real upstream health endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'ok', version: '0.1.0', timestamp: '2026-11-28T12:00:00Z' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(makeRequest('status'), { params: Promise.resolve({ segments: ['status'] }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ configured: true, reachable: true, healthy: true, version: '0.1.0' })
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.example.test/v1/health')
  })

  it('reports a configured but unreachable backend as unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const response = await GET(makeRequest('status'), { params: Promise.resolve({ segments: ['status'] }) })
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ configured: true, reachable: false, healthy: false, status: 'unreachable' })
  })

  it('distinguishes an unconfigured API without calling upstream', async () => {
    delete process.env.BACKEND_API_URL
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(makeRequest('status'), { params: Promise.resolve({ segments: ['status'] }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ configured: false, reachable: false, healthy: false, status: 'unconfigured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('serves a public article listing without a wallet session', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [], nextCursor: null, total: 0 }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(makeRequest('articles'), { params: Promise.resolve({ segments: ['articles'] }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ items: [] })
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.example.test/v1/articles')
  })

  it('forwards the session token as the bearer token on protected requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ user: { id: WALLET } }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(walletRequest('me'), { params: Promise.resolve({ segments: ['me'] }) })
    expect(response.status).toBe(200)
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${SESSION_TOKEN}`)
  })

  it('rejects protected requests locally without a session cookie', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(makeRequest('me'), { params: Promise.resolve({ segments: ['me'] }) })
    expect(response.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects cross-origin mutations before forwarding them', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await POST(walletRequest('me/notifications/read-all', {
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
      body: '{}',
    }), { params: Promise.resolve({ segments: ['me', 'notifications', 'read-all'] }) })
    expect(response.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects mutation requests with a non-JSON content type', async () => {
    const response = await POST(walletRequest('me/notifications/read-all', {
      method: 'POST',
      headers: { origin: 'https://app.example', 'content-type': 'text/plain' },
      body: 'not json',
    }), { params: Promise.resolve({ segments: ['me', 'notifications', 'read-all'] }) })
    expect(response.status).toBe(415)
  })

  it('does not forward protected mutations when the session cookie is missing', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await POST(makeRequest('me/notifications/read-all', {
      method: 'POST',
      headers: { origin: 'https://app.example', 'content-type': 'application/json' },
      body: '{}',
    }), { params: Promise.resolve({ segments: ['me', 'notifications', 'read-all'] }) })
    expect(response.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
