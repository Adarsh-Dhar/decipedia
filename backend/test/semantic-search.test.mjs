import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createSearchService } from '../src/services/search-service.mjs'
import { HttpError } from '../src/http.mjs'

// Unit tests for hybrid semantic search. The fake db implements the three
// repository queries the service issues; the embedder is a stub.

function articleRow(id, overrides = {}) {
  return {
    id,
    slug: `article-${id}`,
    title: `Article ${id}`,
    summary: 'Summary',
    topic: 'Technology',
    topicSlug: 'technology',
    tags: [],
    author: 'Alice',
    authorUsername: 'alice',
    updatedAt: new Date().toISOString(),
    updatedCursor: new Date().toISOString(),
    readingTime: 3,
    revisions: 1,
    verificationStatus: 'verified',
    contentHash: 'b'.repeat(64),
    ...overrides,
  }
}

function createFakeDb({ models = ['test-model'], semantic = [], lexical = [], articles = [] } = {}) {
  return {
    async query(text) {
      if (text.includes('select distinct model from content.article_embeddings')) {
        return { rows: models.map((model) => ({ model })) }
      }
      if (text.includes('from content.article_embeddings e')) {
        return { rows: semantic.map((row) => ({ id: row.id, similarity: row.similarity })) }
      }
      if (text.includes('from content.search_documents sd') && text.includes('ts_rank_cd')) {
        return { rows: lexical }
      }
      if (text.includes('a.id = any($1::uuid[])')) {
        return { rows: articles }
      }
      throw new Error(`unexpected query: ${text.slice(0, 140)}`)
    },
  }
}

function stubEmbedder(vectors = [[0.1, 0.2, 0.3, 0.4]]) {
  return {
    enabled: true,
    config: { model: 'test-model', dimensions: 4 },
    async embed() { return vectors[0] },
    async embedBatch(inputs) { return inputs.map(() => vectors[0]) },
  }
}

describe('semanticQuery', () => {
  it('rejects queries that are too short or too long', async () => {
    const service = createSearchService(createFakeDb(), { embedder: stubEmbedder() })
    await assert.rejects(service.semanticQuery({ q: 'a' }), (error) => error instanceof HttpError && error.status === 400)
    await assert.rejects(service.semanticQuery({ q: 'x'.repeat(201) }), (error) => error.status === 400)
  })

  it('reports unavailable when no embedder is configured', async () => {
    const service = createSearchService(createFakeDb(), {})
    await assert.rejects(service.semanticQuery({ q: 'blockchain' }), (error) => error.status === 503)
  })

  it('returns a useful empty response when the model has no embeddings', async () => {
    const db = createFakeDb({ models: ['other-model'] })
    const service = createSearchService(db, { embedder: stubEmbedder() })
    const result = await service.semanticQuery({ q: 'blockchain' })
    assert.equal(result.mode, 'semantic')
    assert.deepEqual(result.items, [])
    assert.match(result.message, /other-model/)
  })

  it('returns a useful empty response when nothing matches', async () => {
    const service = createSearchService(createFakeDb(), { embedder: stubEmbedder() })
    const result = await service.semanticQuery({ q: 'blockchain' })
    assert.deepEqual(result.items, [])
    assert.equal(result.nextCursor, null)
  })

  it('blends semantic, lexical and freshness into a ranked list', async () => {
    const semanticArticle = articleRow('11111111-1111-4111-8111-111111111111')
    const lexicalOnlyArticle = articleRow('22222222-2222-4222-8222-222222222222', { updatedAt: new Date().toISOString() })
    const db = createFakeDb({
      semantic: [{ id: semanticArticle.id, similarity: 0.9 }],
      lexical: [
        { articleId: semanticArticle.id, rank: 0.5 },
        { articleId: lexicalOnlyArticle.id, rank: 2.0 },
      ],
      articles: [semanticArticle, lexicalOnlyArticle],
    })
    const service = createSearchService(db, { embedder: stubEmbedder() })
    const result = await service.semanticQuery({ q: 'blockchain', limit: 10 })

    assert.equal(result.items.length, 2)
    const [first, second] = result.items
    // The semantic hit should rank first: 0.65*0.9 semantic dominates.
    assert.equal(first.article.id, semanticArticle.id)
    assert.equal(first.type, 'article')
    assert.equal(first.similarity, 0.9)
    assert.ok(first.score > 0.5)
    // The lexical-only hit still appears with a score but no similarity.
    assert.equal(second.article.id, lexicalOnlyArticle.id)
    assert.equal(second.similarity, undefined)
    assert.ok(second.score > 0)
    assert.deepEqual(result.weights, { semantic: 0.65, lexical: 0.25, freshness: 0.1 })
  })

  it('respects the limit', async () => {
    const articles = Array.from({ length: 5 }, (_, i) => articleRow(`33333333-3333-4333-8333-33333333333${i}`))
    const db = createFakeDb({
      semantic: articles.map((article) => ({ id: article.id, similarity: 0.5 })),
      articles,
    })
    const service = createSearchService(db, { embedder: stubEmbedder() })
    const result = await service.semanticQuery({ q: 'blockchain', limit: 2 })
    assert.equal(result.items.length, 2)
  })
})
