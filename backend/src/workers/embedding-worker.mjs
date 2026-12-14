// Embedding worker.
//
// Fills content.article_embeddings for published articles' current revisions
// so semantic search (GET /v1/search?mode=semantic) has vectors to query.
//
// Connects with DATABASE_URL — use the decipedia_embedding_worker_login role
// (member of the NOLOGIN group decipedia_embedding_worker) which can read
// published revisions and write embeddings + the failure ledger only.
// Requires the embedding provider env vars (EMBEDDING_API_URL,
// EMBEDDING_API_KEY, EMBEDDING_MODEL); without them the worker logs and
// exits 0 so deployments without a provider are unaffected.
//
// Usage:
//   DATABASE_URL=postgres://... node src/workers/embedding-worker.mjs [--once]
//
// Scheduling: run under cron/launchd/systemd or continuously with
// EMBEDDING_INTERVAL_MS (default 300000).

import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import pg from 'pg'
import { createEmbedder } from '../services/embedding-service.mjs'
import {
  clearEmbeddingFailure,
  listRevisionsNeedingEmbedding,
  recordEmbeddingFailure,
  upsertEmbedding,
} from '../repositories/embedding-repository.mjs'

const { Pool } = pg

export function embeddingTextFor(row, contentChars = 8000) {
  const tags = Array.isArray(row.tags) ? row.tags.join(', ') : ''
  const body = String(row.content || '').slice(0, contentChars)
  return [row.title, row.summary, tags, body].filter(Boolean).join('\n\n')
}

// One embedding pass: select current published revisions that are missing an
// embedding, whose content hash changed, or whose embedding came from another
// model — embed them in one provider batch, validate every vector's
// dimensions, upsert, and clear the failure ledger. Provider failures are
// recorded per revision in content.embedding_failures and rethrown so the
// caller can log/back off.
export async function runEmbeddingPass({ db, embedder, batchSize = 25, contentChars = 8000, log = console } = {}) {
  const revisions = await listRevisionsNeedingEmbedding(db, { limit: batchSize, model: embedder.config.model })
  if (!revisions.length) return { embedded: 0 }

  let vectors
  try {
    vectors = await embedder.embedBatch(revisions.map((row) => embeddingTextFor(row, contentChars)))
  } catch (error) {
    for (const row of revisions) {
      // eslint-disable-next-line no-await-in-loop
      await recordEmbeddingFailure(db, {
        revisionId: row.revisionId,
        articleId: row.articleId,
        model: embedder.config.model,
        error,
      }).catch((recordError) => log.error?.('embedding-worker: could not record failure:', recordError))
    }
    throw error
  }
  if (!vectors) return { embedded: 0 }

  let embedded = 0
  for (let index = 0; index < revisions.length; index += 1) {
    const row = revisions[index]
    const vector = vectors[index]
    // Defensive dimension check before writing to the vector(1024) column.
    if (!Array.isArray(vector) || vector.length !== embedder.config.dimensions) {
      // eslint-disable-next-line no-await-in-loop
      await recordEmbeddingFailure(db, {
        revisionId: row.revisionId,
        articleId: row.articleId,
        model: embedder.config.model,
        error: new Error(`provider returned a ${Array.isArray(vector) ? vector.length : 'non-array'}-dimensional vector`),
      }).catch(() => undefined)
      continue
    }
    // eslint-disable-next-line no-await-in-loop
    await upsertEmbedding(db, {
      revisionId: row.revisionId,
      articleId: row.articleId,
      model: embedder.config.model,
      contentHash: row.contentHash,
      embedding: vector,
    })
    // eslint-disable-next-line no-await-in-loop
    await clearEmbeddingFailure(db, { revisionId: row.revisionId, model: embedder.config.model }).catch(() => undefined)
    embedded += 1
  }
  log.log?.(`embedding-worker: embedded ${embedded} revision(s) with ${embedder.config.model}`)
  return { embedded }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('DATABASE_URL is required.')
    process.exit(1)
  }

  const embedder = createEmbedder()
  if (!embedder.enabled) {
    console.log('embedding-worker: EMBEDDING_API_URL/EMBEDDING_API_KEY/EMBEDDING_MODEL not configured; semantic search disabled. Exiting.')
    process.exit(0)
  }

  const once = process.argv.includes('--once')
  const batchSize = Math.min(Math.max(Number(process.env.EMBEDDING_BATCH) || 25, 1), 96)
  const intervalMs = Math.max(Number(process.env.EMBEDDING_INTERVAL_MS) || 5 * 60 * 1000, 30_000)
  const contentChars = Math.min(Math.max(Number(process.env.EMBEDDING_CONTENT_CHARS) || 8000, 500), 50000)

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 4,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  })
  pool.on('error', (error) => console.error('embedding-worker pool error:', error))

  const db = { query: (text, values) => pool.query(text, values) }
  const pass = () => runEmbeddingPass({ db, embedder, batchSize, contentChars })

  let activePass = null
  let stopped = false
  let timer = null

  async function tick() {
    if (activePass || stopped) return activePass
    activePass = pass().catch((error) => {
      console.error('embedding-worker pass failed:', error)
    }).finally(() => {
      activePass = null
    })
    return activePass
  }

  async function shutdown() {
    stopped = true
    if (timer) clearInterval(timer)
    if (activePass) await activePass
    await pool.end().catch(() => undefined)
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  try {
    if (once) {
      await pass()
      await pool.end()
      return
    }
    console.log(`embedding-worker: polling every ${intervalMs}ms (batch=${batchSize}, model=${embedder.config.model})`)
    await tick()
    timer = setInterval(() => { void tick() }, intervalMs)
    await new Promise(() => {})
  } finally {
    if (timer) clearInterval(timer)
  }
}

const invokedAsScript = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (invokedAsScript) {
  main().catch(async (error) => {
    console.error('embedding-worker failed:', error)
    process.exit(1)
  })
}
