// Embedding worker.
//
// Fills content.article_embeddings for published articles' current revisions
// so semantic search (GET /v1/search?mode=semantic) has vectors to query.
//
// Connects with DATABASE_URL — the decipedia_backend role already holds
// select/insert/update on content.article_embeddings. Requires the embedding
// provider env vars (EMBEDDING_API_URL, EMBEDDING_API_KEY, EMBEDDING_MODEL);
// without them the worker logs and exits 0 so deployments without a provider
// are unaffected.
//
// Usage:
//   DATABASE_URL=postgres://... node src/workers/embedding-worker.mjs [--once]
//
// Scheduling: run under cron/launchd/systemd or continuously with
// EMBEDDING_INTERVAL_MS (default 300000).

import pg from 'pg'
import { createEmbedder } from '../services/embedding-service.mjs'
import { listRevisionsNeedingEmbedding, upsertEmbedding } from '../repositories/embedding-repository.mjs'

const { Pool } = pg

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

function embeddingText(row) {
  const tags = Array.isArray(row.tags) ? row.tags.join(', ') : ''
  const body = String(row.content || '').slice(0, contentChars)
  return [row.title, row.summary, tags, body].filter(Boolean).join('\n\n')
}

async function runPass() {
  const revisions = await listRevisionsNeedingEmbedding(db, { limit: batchSize, model: embedder.config.model })
  if (!revisions.length) return { embedded: 0 }
  const vectors = await embedder.embedBatch(revisions.map(embeddingText))
  if (!vectors) return { embedded: 0 }
  for (let index = 0; index < revisions.length; index += 1) {
    const row = revisions[index]
    // eslint-disable-next-line no-await-in-loop
    await upsertEmbedding(db, {
      revisionId: row.revisionId,
      articleId: row.articleId,
      model: embedder.config.model,
      contentHash: row.contentHash,
      embedding: vectors[index],
    })
  }
  console.log(`embedding-worker: embedded ${revisions.length} revision(s) with ${embedder.config.model}`)
  return { embedded: revisions.length }
}

let activePass = null
let stopped = false
let timer = null

async function tick() {
  if (activePass || stopped) return activePass
  activePass = runPass().catch((error) => {
    console.error('embedding-worker pass failed:', error)
  }).finally(() => {
    activePass = null
  })
  return activePass
}

async function main() {
  if (once) {
    await runPass()
    await pool.end()
    return
  }
  console.log(`embedding-worker: polling every ${intervalMs}ms (batch=${batchSize}, model=${embedder.config.model})`)
  await tick()
  timer = setInterval(() => { void tick() }, intervalMs)
  await new Promise(() => {})
  clearInterval(timer)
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

main().catch(async (error) => {
  console.error('embedding-worker failed:', error)
  await pool.end().catch(() => undefined)
  process.exit(1)
})
