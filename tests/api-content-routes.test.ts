import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient }))

import { GET, POST } from '../app/api/content/[...segments]/route'

function makeRequest(path: string, init: ConstructorParameters<typeof NextRequest>[1] = {}) {
  return new NextRequest(`https://app.example/api/content/${path}`, init)
}

function anonymousSupabase() {
  createClient.mockResolvedValue({ auth: {
    getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
    getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
  } })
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

  it('serves a public article listing without asking for a Supabase session', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [], nextCursor: null, total: 0 }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(makeRequest('articles'), { params: Promise.resolve({ segments: ['articles'] }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ items: [] })
    expect(createClient).not.toHaveBeenCalled()
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.example.test/v1/articles')
  })

  it('rejects protected requests locally for anonymous users', async () => {
    anonymousSupabase()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await GET(makeRequest('me'), { params: Promise.resolve({ segments: ['me'] }) })
    expect(response.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects cross-origin mutations before forwarding them', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await POST(makeRequest('me/notifications/read-all', {
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
      body: '{}',
    }), { params: Promise.resolve({ segments: ['me', 'notifications', 'read-all'] }) })
    expect(response.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(createClient).not.toHaveBeenCalled()
  })

  it('rejects mutation requests with a non-JSON content type', async () => {
    const response = await POST(makeRequest('me/notifications/read-all', {
      method: 'POST',
      headers: { origin: 'https://app.example', 'content-type': 'text/plain' },
      body: 'not json',
    }), { params: Promise.resolve({ segments: ['me', 'notifications', 'read-all'] }) })
    expect(response.status).toBe(415)
  })

  it('does not forward protected mutations when authentication is missing', async () => {
    anonymousSupabase()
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
