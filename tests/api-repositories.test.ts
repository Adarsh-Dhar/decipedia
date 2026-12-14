import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiClientError } from '../lib/api-client'
import { createApiRepositories } from '../lib/api-repositories'
import { articleWriteInputSchema, publicationStatusResponseSchema } from '../lib/api-schemas'

vi.mock('../lib/app-config', () => ({ appConfig: { transactionDomains: ['wallet.example'] } }))

const baseUrl = 'https://api.decipedia.test/v1/'
const articleSummary = {
  id: 'article-1',
  slug: 'clear-contracts',
  title: 'Clear contracts',
  summary: 'Why explicit APIs matter.',
  topic: 'Developer Tools',
  tags: ['APIs'],
  author: 'Maya Chen',
  updatedAt: '2026-11-28T12:00:00Z',
  readingTime: 4,
  revisions: 2,
  verificationStatus: 'verified',
} as const

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => { vi.stubEnv('BACKEND_API_URL', baseUrl) })
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('HTTP repositories', () => {
  it('serializes article filters and validates the OpenAPI page shape', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ items: [articleSummary], nextCursor: null, total: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    const repositories = createApiRepositories()

    const result = await repositories.articles.list({ query: 'open APIs', topic: 'developer-tools', sort: 'updated', limit: 20 })

    expect(result.items[0].slug).toBe('clear-contracts')
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.toString()).toBe('q=open+APIs&topic=developer-tools&sort=updated&limit=20')
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${baseUrl}articles?q=open+APIs&topic=developer-tools&sort=updated&limit=20`)
  })

  it('unwraps article detail envelopes without inventing absent content', async () => {
    const detail = { ...articleSummary, content: '# Clear contracts', references: ['https://example.org/contracts'], transactionHash: null }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ article: detail })))
    const article = await createApiRepositories().articles.get('clear-contracts')
    expect(article).toMatchObject({ slug: 'clear-contracts', content: '# Clear contracts', references: ['https://example.org/contracts'] })
  })

  it('returns a non-matching search result union as declared by the contract', async () => {
    const topic = { slug: 'apis', name: 'APIs', description: 'Design of APIs', articleCount: 3 }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ query: 'api', items: [{ type: 'topic', topic }], nextCursor: null })))
    const results = await createApiRepositories().search.query('api')
    expect(results.items).toEqual([{ type: 'topic', topic }])
  })

  it('forwards validated Supabase bearer credentials on protected mutations', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ notification: { id: 'n-1', title: 'Update', body: 'An article changed.', createdAt: '2026-11-28T12:00:00Z', readAt: '2026-11-28T12:10:00Z' } }))
    vi.stubGlobal('fetch', fetchMock)
    const repositories = createApiRepositories({ getAccessToken: async () => 'verified-supabase-session' })

    await repositories.me.markNotificationRead('n-1')

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit]
    expect(String(url)).toBe(`${baseUrl}me/notifications/n-1`)
    expect(init.method).toBe('PATCH')
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer verified-supabase-session')
    expect(JSON.parse(String(init.body))).toEqual({ read: true })
  })

  it('prepares a publication without exposing realm arguments or treating it as confirmed', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      publicationId: 'publication-1',
      status: 'awaiting-wallet',
      contentHash: 'sha256:opaque-backend-hash',
      expectedWalletAddress: 'g1publisher',
      transaction: { chainId: 'dev', rpcUrl: 'http://127.0.0.1:36657', realmPath: 'gno.land/r/dev/articles', functionName: 'PublishArticle', args: ['clear-contracts', 'API contracts', 'Explicit boundaries help teams.', 'Developer Tools', 'APIs', '', 'A clear contract.'], memo: 'Decipedia:publication-1' },
      expiresAt: '2026-11-28T13:00:00Z',
    }, 201))
    vi.stubGlobal('fetch', fetchMock)
    const repositories = createApiRepositories({ getAccessToken: async () => 'supabase-token' })

    const publication = await repositories.publications.prepare({
      kind: 'article-create',
      walletAddress: 'g1publisher',
      idempotencyKey: 'publication-attempt-001',
      article: { title: 'API contracts', summary: 'Explicit boundaries help teams.', topic: 'Developer Tools', tags: ['APIs'], content: 'A clear contract.', references: [] },
    })

    expect(publication.status).toBe('awaiting-wallet')
    expect(publication.transaction.realmPath).toBe('gno.land/r/dev/articles')
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${baseUrl}publications/prepare`)
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).not.toHaveProperty('realmFunction')
  })

  it('rejects invalid contract payloads rather than returning untyped data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ items: [{ ...articleSummary, verificationStatus: 'maybe' }] })))
    await expect(createApiRepositories().articles.list()).rejects.toBeInstanceOf(ApiClientError)
  })

  it('rejects malformed URLs as validation failures instead of runtime URL errors', () => {
    const article = {
      title: 'API contracts',
      summary: 'Explicit boundaries help teams.',
      topic: 'Developer Tools',
      tags: ['APIs'],
      content: 'A clear contract.',
      references: ['not a url'],
    }
    expect(articleWriteInputSchema.safeParse(article).success).toBe(false)

    const publication = {
      publicationId: 'publication-1',
      status: 'confirmed',
      contentHash: 'sha256:opaque-backend-hash',
      transactionHash: 'tx-1',
      articleSlug: 'clear-contracts',
      revisionId: 'revision-1',
      explorerUrl: 'not a url',
      failureCode: null,
      failureMessage: null,
      updatedAt: '2026-11-28T12:00:00Z',
    }
    expect(publicationStatusResponseSchema.safeParse(publication).success).toBe(false)
  })

  it('accepts DOI and ISBN references alongside HTTP(S) URLs', () => {
    const article = {
      title: 'API contracts',
      summary: 'Explicit boundaries help teams.',
      topic: 'Developer Tools',
      tags: ['APIs'],
      content: 'A clear contract.',
      references: [
        'https://example.org/contracts',
        'doi:10.1234/example.5678',
        '10.1000/xyz123',
        'isbn:9780306406157',
        'ISBN: 0306406152',
      ],
    }
    expect(articleWriteInputSchema.safeParse(article).success).toBe(true)
    expect(articleWriteInputSchema.safeParse({ ...article, references: ['see the docs'] }).success).toBe(false)
  })

  it('keeps transaction explorer URLs HTTPS-only and limited to configured domains', () => {
    const publication = {
      publicationId: 'publication-1',
      status: 'confirmed',
      contentHash: 'sha256:opaque-backend-hash',
      transactionHash: 'tx-1',
      articleSlug: 'clear-contracts',
      revisionId: 'revision-1',
      failureCode: null,
      failureMessage: null,
      updatedAt: '2026-11-28T12:00:00Z',
    }

    expect(publicationStatusResponseSchema.safeParse({ ...publication, explorerUrl: 'https://tx.wallet.example/tx/1' }).success).toBe(true)
    expect(publicationStatusResponseSchema.safeParse({ ...publication, explorerUrl: 'http://tx.wallet.example/tx/1' }).success).toBe(false)
    expect(publicationStatusResponseSchema.safeParse({ ...publication, explorerUrl: 'https://evil.example/tx/1' }).success).toBe(false)
  })
})
