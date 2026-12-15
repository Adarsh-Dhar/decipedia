// Permanent archive worker: snapshots every published revision that lacks an
// archive record into ARCHIVE_DIR (and ARCHIVE_MIRROR_URL when configured).
//
// Usage: DATABASE_URL=... node src/workers/archive-worker.mjs [--once] [--limit 200]
// Runs forever by default, re-scanning every ARCHIVE_POLL_MS (default 60s).

import { createArchiveService } from '../services/archive-service.mjs'
import { db, pool } from '../db/pool.mjs'

const args = process.argv.slice(2)
const once = args.includes('--once')
const limitIndex = args.indexOf('--limit')
const limit = limitIndex >= 0 ? Number(args[limitIndex + 1]) || 200 : 200
const pollMs = Number(process.env.ARCHIVE_POLL_MS) || 60_000

const archive = createArchiveService(db)

// Surface storage misconfiguration once at startup instead of letting every
// archive job fail with the same policy error.
const storageConfig = archive.storageConfig()
if (!storageConfig.durable) {
  console.error(`[archive-worker] archive storage is not durable: ${storageConfig.problems.join('; ')}`)
}

async function tick() {
  const result = await archive.archivePending({ limit })
  if (result.processed || result.failed) {
    console.log(`[archive-worker] archived=${result.processed} failed=${result.failed}`)
    for (const failure of result.failures.slice(0, 10)) {
      console.error(`[archive-worker] ${failure.articleSlug} rev ${failure.revisionId}: ${failure.error}`)
    }
  }
  return result
}

try {
  do {
    await tick()
    if (once) break
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  } while (true)
} finally {
  await pool.end()
}
