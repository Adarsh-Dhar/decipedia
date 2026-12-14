import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { describe, it } from 'node:test'
import { createApiKeyService } from '../src/services/api-key-service.mjs'
import { createExportService, exportFormat } from '../src/services/export-service.mjs'
import { buildPdf } from '../src/pdf.mjs'

const OWNER = 'g1testowner'

function fakeKeyDb({ windows = new Map() } = {}) {
  const keys = new Map()
  return {
    keys,
    windows,
    async query(text, values = []) {
      if (text.includes('insert into content.api_keys')) {
        const [ownerAddress, name, keyPrefix, keyHash, scopes, rateLimitPerMinute, expiresAt] = values
        const row = {
          id: randomUUID(), ownerAddress, name, keyPrefix, scopes,
          rateLimitPerMinute, expiresAt, createdAt: new Date(), lastUsedAt: null, revokedAt: null,
        }
        keys.set(keyHash, row)
        return { rows: [{ ...row }] }
      }
      if (text.includes('from content.api_keys') && text.includes('key_hash')) {
        const row = keys.get(values[0])
        return { rows: row ? [{ ...row, keyHash: values[0] }] : [] }
      }
      if (text.includes('from content.api_keys') && text.includes('owner_address')) {
        return { rows: [...keys.values()].map((row) => ({ ...row })) }
      }
      if (text.includes('update content.api_keys set revoked_at')) {
        for (const row of keys.values()) {
          if (row.id === values[0] && row.ownerAddress === values[1] && !row.revokedAt) {
            row.revokedAt = new Date()
            return { rows: [{ id: row.id }] }
          }
        }
        return { rows: [] }
      }
      if (text.includes('update content.api_keys set last_used_at')) return { rows: [] }
      if (text.includes('insert into content.api_key_windows')) {
        const [keyId, windowStart] = values
        const id = `${keyId}:${windowStart.toISOString()}`
        const count = (windows.get(id) || 0) + 1
        windows.set(id, count)
        return { rows: [{ request_count: count }] }
      }
      if (text.includes('delete from content.api_key_windows')) return { rows: [] }
      throw new Error(`unexpected query: ${text.slice(0, 80)}`)
    },
  }
}

describe('api key service', () => {
  it('creates a key, returns the secret once and stores only its hash', async () => {
    const db = fakeKeyDb()
    const service = createApiKeyService(db)
    const { apiKey, key } = await service.createKey(OWNER, {
      name: 'Docs bot', scopes: ['read:articles', 'read:search'], rateLimitPerMinute: 60,
    })
    assert.match(key, /^dcp_live_[0-9a-f]{64}$/)
    assert.equal(apiKey.keyPrefix, key.slice(0, 16))
    assert.ok(!('keyHash' in apiKey))
    const storedHash = createHash('sha256').update(key, 'utf8').digest('hex')
    assert.ok(db.keys.has(storedHash))
    assert.ok(!db.keys.has(key))
  })

  it('validates live keys and rejects revoked, expired and malformed tokens', async () => {
    const db = fakeKeyDb()
    const service = createApiKeyService(db)
    const { key } = await service.createKey(OWNER, { name: 'K1' })
    const live = await service.validateKey(key)
    assert.equal(live.ownerAddress, OWNER)
    assert.deepEqual(live.scopes, ['read:articles'])
    assert.equal(await service.validateKey('dcp_live_' + '0'.repeat(64)), null)
    assert.equal(await service.validateKey('not-a-key'), null)
    await service.revokeKey(OWNER, live.id)
    assert.equal(await service.validateKey(key), null)
  })

  it('enforces scopes and rate limits', async () => {
    const db = fakeKeyDb()
    const service = createApiKeyService(db)
    const { apiKey } = await service.createKey(OWNER, { name: 'Limited', rateLimitPerMinute: 2 })
    const key = { ...apiKey, scopes: apiKey.scopes }
    service.requireScope(key, 'read:articles')
    assert.throws(() => service.requireScope(key, 'export:content'), (error) => error.status === 403)

    const first = await service.enforceRateLimit(key)
    assert.equal(first.remaining, 1)
    const second = await service.enforceRateLimit(key)
    assert.equal(second.remaining, 0)
    await assert.rejects(service.enforceRateLimit(key), (error) => {
      assert.equal(error.status, 429)
      assert.ok(error.details.retryAfter >= 1)
      return true
    })
  })

  it('rejects invalid creation input', async () => {
    const service = createApiKeyService(fakeKeyDb())
    await assert.rejects(service.createKey(OWNER, { name: '' }), (e) => e.status === 400)
    await assert.rejects(service.createKey(OWNER, { name: 'x', scopes: ['admin:all'] }), (e) => e.status === 400)
    await assert.rejects(service.createKey(OWNER, { name: 'x', rateLimitPerMinute: 0 }), (e) => e.status === 400)
    await assert.rejects(service.createKey(OWNER, { name: 'x', expiresAt: '2000-01-01' }), (e) => e.status === 400)
  })
})

describe('article export', () => {
  const ROW = {
    slug: 'exp-article', title: 'Export Article', summary: 'Sum.', topic: 'T', topicSlug: 't',
    tags: ['x'], content: 'Body text.', referenceUrls: ['https://example.com'],
    contentHash: 'ab'.repeat(32), transactionHash: 'TX1', verificationStatus: 'verified',
    revisionNumber: 3, revisionId: 'rev-1', authorUsername: 'alice', authorName: 'Alice',
    authorWalletAddress: 'g1alice', updatedAt: new Date('2026-01-02T00:00:00Z'),
    createdAt: new Date(), status: 'published',
  }

  function dbWith(row) {
    return {
      async query(text, values = []) {
        if (text.includes('from content.articles a')) {
          return { rows: row && values[0] === row.slug ? [row] : [] }
        }
        if (text.includes('from content.article_forks')) return { rows: [] }
        throw new Error(`unexpected query: ${text.slice(0, 80)}`)
      },
    }
  }

  it('renders json, md and html with provenance fields', async () => {
    const service = createExportService(dbWith(ROW))
    const json = await service.exportArticle('exp-article', 'json')
    const parsed = JSON.parse(json.body)
    assert.equal(parsed.article.revisionNumber, 3)
    assert.equal(parsed.article.contentHash, ROW.contentHash)
    assert.equal(parsed.article.transactionHash, 'TX1')
    assert.equal(parsed.article.verificationStatus, 'verified')
    assert.ok(parsed.exportedAt)

    const md = await service.exportArticle('exp-article', 'md')
    assert.match(md.body, /# Export Article/)
    assert.match(md.body, /Content hash: ababab/)
    assert.match(md.body, /Verification: verified/)

    const html = await service.exportArticle('exp-article', 'html')
    assert.match(html.body, /<h1>Export Article<\/h1>/)
    assert.match(html.body, /TX1/)
  })

  it('renders a PDF and rejects bad formats/slugs', async () => {
    const service = createExportService(dbWith(ROW))
    const pdf = await service.exportArticle('exp-article', 'pdf')
    assert.equal(pdf.contentType, 'application/pdf')
    assert.equal(pdf.body.subarray(0, 8).toString(), '%PDF-1.4')
    await assert.rejects(service.exportArticle('exp-article', 'docx'), (e) => e.status === 400)
    await assert.rejects(service.exportArticle('missing', 'json'), (e) => e.status === 404)
    assert.equal(exportFormat('JSON'), 'json')
    assert.throws(() => exportFormat('xml'), (e) => e.status === 400)
  })

  it('produces a structurally valid minimal PDF', () => {
    const pdf = buildPdf({ title: 'T', lines: [{ text: 'Hello' }] })
    const text = pdf.toString('latin1')
    assert.ok(text.includes('startxref'))
    assert.ok(text.includes('%%EOF'))
  })
})
