import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createEmbedder, embeddingConfig } from '../src/services/embedding-service.mjs'

const ENV = {
  EMBEDDING_API_URL: 'https://embeddings.example.com/v1',
  EMBEDDING_API_KEY: 'test-key',
  EMBEDDING_MODEL: 'test-model',
  EMBEDDING_DIMENSIONS: '4',
  EMBEDDING_TIMEOUT_MS: '1000',
}

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }
}

function embeddingsBody(inputs, dimensions = 4) {
  return {
    data: inputs.map((_, index) => ({
      index,
      embedding: Array.from({ length: dimensions }, (_, i) => index + i / 10),
    })),
  }
}

describe('embedding config', () => {
  it('is disabled without provider env vars', () => {
    const config = embeddingConfig({})
    assert.equal(config.enabled, false)
    const embedder = createEmbedder({})
    assert.equal(embedder.enabled, false)
  })

  it('reads dimensions, model and endpoint from env', () => {
    const config = embeddingConfig(ENV)
    assert.equal(config.enabled, true)
    assert.equal(config.dimensions, 4)
    assert.equal(config.model, 'test-model')
  })
})

describe('embedder', () => {
  it('returns null from embedBatch when disabled', async () => {
    const embedder = createEmbedder({})
    assert.equal(await embedder.embedBatch(['hello']), null)
    assert.equal(await embedder.embed('hello'), null)
  })

  it('embeds a batch and orders results by index', async () => {
    const calls = []
    const fetchImpl = async (url, init) => {
      calls.push({ url, init })
      const { input } = JSON.parse(init.body)
      // Return out of order to prove index sorting works.
      return jsonResponse({ data: [...embeddingsBody(input).data].reverse() })
    }
    const embedder = createEmbedder(ENV, { fetchImpl })
    const vectors = await embedder.embedBatch(['a', 'b'])
    assert.equal(vectors.length, 2)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://embeddings.example.com/v1/embeddings')
    assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key')
    assert.deepEqual(JSON.parse(calls[0].init.body).dimensions, 4)
    assert.deepEqual(vectors[0], embeddingsBody(['a', 'b']).data[0].embedding)
    assert.deepEqual(vectors[1], embeddingsBody(['a', 'b']).data[1].embedding)
  })

  it('rejects vectors with the wrong dimensions', async () => {
    const fetchImpl = async () => jsonResponse(embeddingsBody(['x'], 3))
    const embedder = createEmbedder(ENV, { fetchImpl })
    await assert.rejects(embedder.embed('x'), /unexpected size/)
  })

  it('rejects a mismatched result count', async () => {
    const fetchImpl = async () => jsonResponse({ data: [] })
    const embedder = createEmbedder(ENV, { fetchImpl })
    await assert.rejects(embedder.embedBatch(['x', 'y']), /unexpected result count/)
  })

  it('retries transient 5xx failures and then succeeds', async () => {
    let calls = 0
    const fetchImpl = async () => {
      calls += 1
      if (calls < 3) return jsonResponse({ error: 'busy' }, { ok: false, status: 503 })
      return jsonResponse(embeddingsBody(['x']))
    }
    const embedder = createEmbedder(ENV, { fetchImpl })
    const vectors = await embedder.embed('x')
    assert.equal(calls, 3)
    assert.equal(vectors.length, 4)
  })

  it('does not retry permanent 4xx failures', async () => {
    let calls = 0
    const fetchImpl = async () => {
      calls += 1
      return jsonResponse({ error: 'bad request' }, { ok: false, status: 400 })
    }
    const embedder = createEmbedder(ENV, { fetchImpl })
    await assert.rejects(embedder.embed('x'), /400/)
    assert.equal(calls, 1)
  })

  it('retries network errors', async () => {
    let calls = 0
    const fetchImpl = async () => {
      calls += 1
      if (calls === 1) throw new TypeError('fetch failed')
      return jsonResponse(embeddingsBody(['x']))
    }
    const embedder = createEmbedder(ENV, { fetchImpl })
    const vectors = await embedder.embed('x')
    assert.equal(calls, 2)
    assert.ok(vectors)
  })
})
