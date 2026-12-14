import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { embeddingTextFor, runEmbeddingPass } from '../src/workers/embedding-worker.mjs'

const silentLog = { log() {}, error() {} }

// Unit tests for the embedding worker pass. The fake db implements the
// repository SQL shapes the worker issues; the embedder is a stub so no
// provider is needed.

function revisionRow(overrides = {}) {
  return {
    revisionId: 'rev-1',
    articleId: 'art-1',
    slug: 'test',
    title: 'Title',
    summary: 'Summary',
    content: 'Body text',
    tags: ['a'],
    referenceUrls: [],
    contentHash: 'a'.repeat(64),
    ...overrides,
  }
}

// runEmbeddingPass talks to repositories, which issue db.query calls. The
// fake db below implements those SQL shapes directly.
function createRepositoryDb({ revisions = [], failEmbed = null } = {}) {
  const state = { upserts: [], failures: new Map(), clears: [] }
  const embedder = {
    config: { model: 'test-model', dimensions: 4 },
    enabled: true,
    async embedBatch(inputs) {
      if (failEmbed) throw failEmbed
      return inputs.map((_, index) => Array.from({ length: 4 }, (_, i) => index + i))
    },
  }
  const db = {
    state,
    embedder,
    async query(text, values = []) {
      if (text.includes('from content.articles a') && text.includes('article_embeddings')) {
        return { rows: revisions }
      }
      if (text.includes('insert into content.article_embeddings')) {
        state.upserts.push({ revisionId: values[0], articleId: values[1], model: values[2], contentHash: values[3], embedding: values[4] })
        return { rows: [] }
      }
      if (text.includes('insert into content.embedding_failures')) {
        const key = `${values[0]}:${values[2]}`
        const prior = state.failures.get(key)?.attempts || 0
        state.failures.set(key, { revisionId: values[0], articleId: values[1], model: values[2], attempts: prior + 1, lastError: values[3] })
        return { rows: [] }
      }
      if (text.includes('delete from content.embedding_failures')) {
        state.clears.push({ revisionId: values[0], model: values[1] })
        return { rows: [] }
      }
      throw new Error(`unexpected query: ${text.slice(0, 120)}`)
    },
  }
  return db
}

describe('embeddingTextFor', () => {
  it('joins title, summary, tags and truncated body', () => {
    const text = embeddingTextFor(revisionRow({ content: 'x'.repeat(100) }), 10)
    assert.equal(text, 'Title\n\nSummary\n\na\n\n' + 'x'.repeat(10))
  })
})

describe('runEmbeddingPass', () => {
  it('embeds revisions needing embeddings and clears failure rows', async () => {
    const db = createRepositoryDb({ revisions: [revisionRow()] })
    const result = await runEmbeddingPass({ db, embedder: db.embedder, batchSize: 25, log: silentLog })
    assert.equal(result.embedded, 1)
    assert.equal(db.state.upserts.length, 1)
    assert.equal(db.state.upserts[0].model, 'test-model')
    assert.equal(db.state.upserts[0].contentHash, 'a'.repeat(64))
    assert.equal(db.state.clears.length, 1)
  })

  it('does nothing when no revisions need embeddings', async () => {
    const db = createRepositoryDb({ revisions: [] })
    const result = await runEmbeddingPass({ db, embedder: db.embedder, log: silentLog })
    assert.equal(result.embedded, 0)
    assert.equal(db.state.upserts.length, 0)
  })

  it('records a failure for every revision when the provider fails', async () => {
    const db = createRepositoryDb({ revisions: [revisionRow(), revisionRow({ revisionId: 'rev-2', articleId: 'art-2' })], failEmbed: new Error('provider down') })
    await assert.rejects(runEmbeddingPass({ db, embedder: db.embedder, log: silentLog }), /provider down/)
    assert.equal(db.state.failures.size, 2)
    assert.equal(db.state.upserts.length, 0)
    for (const failure of db.state.failures.values()) {
      assert.equal(failure.attempts, 1)
      assert.match(failure.lastError, /provider down/)
    }
  })

  it('skips vectors with wrong dimensions and records them as failures', async () => {
    const db = createRepositoryDb({ revisions: [revisionRow()] })
    db.embedder.embedBatch = async () => [[1, 2, 3]] // 3 dims, expected 4
    const result = await runEmbeddingPass({ db, embedder: db.embedder, log: silentLog })
    assert.equal(result.embedded, 0)
    assert.equal(db.state.upserts.length, 0)
    assert.equal(db.state.failures.size, 1)
    assert.match([...db.state.failures.values()][0].lastError, /3-dimensional/)
  })
})
