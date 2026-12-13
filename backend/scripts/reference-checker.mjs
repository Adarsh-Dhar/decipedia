// Reference health worker.
//
// Finds verified revisions with unchecked (or stale) reference URLs, probes
// each URL with SSRF protections (see services/reference-checker.mjs) and
// upserts the result into content.reference_checks.
//
// Run with the dedicated checker role when available:
//   DATABASE_URL=... node backend/scripts/reference-checker.mjs [--limit 200] [--recheck-hours 168]
//
// The worker is idempotent: unchecked references are discovered via
// listUncheckedReferences, stale ones via listStaleReferences, and results are
// upserted on (revision_id, url).

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import pg from 'pg'
import { checkUrl } from '../src/services/reference-checker.mjs'
import { listStaleReferences, listUncheckedReferences, upsertReferenceCheck } from '../src/repositories/reference-repository.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true })
dotenv.config({ path: path.join(projectRoot, '.env.development.local'), quiet: true })
dotenv.config({ path: path.join(projectRoot, 'backend', '.env.local'), quiet: true, override: true })

const args = process.argv.slice(2)
function argValue(name, fallback) {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const limit = Number(argValue('--limit', '200'))
const recheckHours = Number(argValue('--recheck-hours', '168'))
const concurrency = Math.max(1, Number(argValue('--concurrency', '8')))

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required.')
  process.exit(1)
}
if (!Number.isInteger(limit) || limit < 1 || limit > 5000) {
  console.error('--limit must be an integer between 1 and 5000.')
  process.exit(1)
}

const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
const db = { query: (text, values) => pool.query(text, values) }

async function runPool(items, worker, size) {
  const queue = [...items]
  const runners = Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift()
      await worker(item)
    }
  })
  await Promise.all(runners)
}

try {
  const [unchecked, stale] = await Promise.all([
    listUncheckedReferences(db, { limit }),
    listStaleReferences(db, { olderThanHours: recheckHours, limit }),
  ])
  const seen = new Set()
  const targets = [...unchecked, ...stale].filter((row) => {
    const key = `${row.revisionId}:${row.url}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  console.log(`Reference checker: ${targets.length} URL(s) to check (${unchecked.length} new, ${stale.length} stale).`)
  let done = 0
  await runPool(targets, async ({ revisionId, url }) => {
    const result = await checkUrl(url)
    await upsertReferenceCheck(db, { revisionId, url, ...result })
    done += 1
    if (done % 25 === 0) console.log(`  checked ${done}/${targets.length}`)
  }, concurrency)
  console.log(`Reference checker: finished ${done} check(s).`)
} finally {
  await pool.end()
}
