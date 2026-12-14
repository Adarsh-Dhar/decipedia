import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { createApiServer } from '../src/app.mjs'

// Route-level tests for developer API-key auth in app.mjs. Uses a fake db so
// no PostgreSQL is required; the point is the HTTP contract: 401/403/429/500
// behaviour and that a failing last-used write cannot crash the request.

const RAW_KEY = `dcp_live_${'a'.repeat(64)}`
const RAW_KEY_NO_SCOPE = `dcp_live_${'b'.repeat(64)}`
const KEY_HASH = createHash('sha256').update(RAW_KEY, 'utf8').digest('hex')
const NO_SCOPE_HASH = createHash('sha256').update(RAW_KEY_NO_SCOPE, 'utf8').digest('hex')

function keyRow(hash, scopes, overrides = {}) {
  return {
    id: randomUUID(),
    ownerAddress: 'g1owner',
    name: 'test',
    keyPrefix: 'dcp_live_aaaaaaaa',
    keyHash: hash,
    scopes,
    rateLimitPerMinute: 120,
    expiresAt: null,
    createdAt: new Date(),
    lastUsedAt: null,
    revokedAt: null,
    ...overrides,
  }
}

function fakeDb({ failValidate = false, failTouch = false } = {}) {
  const keys = new Map([
    [KEY_HASH, keyRow(KEY_HASH, ['read:articles', 'read:topics', 'read:search', 'read:provenance', 'export:content'])],
    [NO_SCOPE_HASH, keyRow(NO_SCOPE_HASH, ['read:topics'])],
  ])
  const windows = new Map()
  return {
    keys,
    windows,
    failValidate,
    failTouch,
    async query(text, values = []) {
      if (text.includes('from content.api_keys') && text.includes('key_hash')) {
        if (this.failValidate) throw new Error('database unavailable')
        const row = keys.get(values[0])
        return { rows: row ? [{ ...row }] : [] }
      }
      if (text.includes('insert into content.api_key_windows')) {
        const id = `${values[0]}:${values[1].toISOString()}`
        const count = (windows.get(id) || 0) + 1
        windows.set(id, count)
        return { rows: [{ request_count: count }] }
      }
      if (text.includes('delete from content.api_key_windows')) return { rows: [] }
      if (text.includes('update content.api_keys set last_used_at')) {
        if (this.failTouch) throw new Error('last-used write failed')
        return { rows: [] }
      }
      // Any other read returns empty pages so public routes resolve cleanly.
      return { rows: [] }
    },
  }
}

let server
let baseUrl
let db

before(async () => {
  db = fakeDb()
  server = createApiServer({
    verifyAccessToken: async () => ({ userId: randomUUID(), walletAddress: 'g1owner' }),
    allowedOrigins: [],
    db,
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
})

function get(path, headers = {}) {
  return fetch(`${baseUrl}${path}`, { headers })
}

describe('developer API key auth', () => {
  it('rejects requests without an API key', async () => {
    const response = await get('/v1/public/articles')
    assert.equal(response.status, 401)
    const body = await response.json()
    assert.equal(body.error.code, 'UNAUTHORIZED')
  })

  it('rejects malformed and unknown keys', async () => {
    for (const token of ['not-a-key', `dcp_live_${'f'.repeat(64)}`]) {
      const response = await get('/v1/public/articles', { Authorization: `Bearer ${token}` })
      assert.equal(response.status, 401)
    }
  })

  it('accepts a valid key and returns rate-limit headers', async () => {
    const response = await get('/v1/public/articles', { Authorization: `Bearer ${RAW_KEY}` })
    assert.equal(response.status, 200)
    assert.ok(response.headers.get('x-ratelimit-limit'))
    assert.ok(response.headers.get('x-ratelimit-remaining') !== null)
  })

  it('enforces scopes with 403', async () => {
    const response = await get('/v1/public/articles', { Authorization: `Bearer ${RAW_KEY_NO_SCOPE}` })
    assert.equal(response.status, 403)
    const scoped = await get('/v1/public/topics', { Authorization: `Bearer ${RAW_KEY_NO_SCOPE}` })
    assert.equal(scoped.status, 200)
  })

  it('returns a JSON 500 when key validation hits a database failure', async () => {
    db.failValidate = true
    try {
      const response = await get('/v1/public/articles', { Authorization: `Bearer ${RAW_KEY}` })
      assert.equal(response.status, 500)
      const body = await response.json()
      assert.equal(body.error.code, 'INTERNAL_ERROR')
    } finally {
      db.failValidate = false
    }
  })

  it('still serves the request when the last-used write fails', async () => {
    db.failTouch = true
    try {
      const response = await get('/v1/public/topics', { Authorization: `Bearer ${RAW_KEY}` })
      assert.equal(response.status, 200)
    } finally {
      db.failTouch = false
    }
  })

  it('rejects revoked keys', async () => {
    const row = db.keys.get(KEY_HASH)
    row.revokedAt = new Date()
    try {
      const response = await get('/v1/public/articles', { Authorization: `Bearer ${RAW_KEY}` })
      assert.equal(response.status, 401)
    } finally {
      row.revokedAt = null
    }
  })
})
