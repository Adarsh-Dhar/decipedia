// Reference-checker worker.
//
// Separate scheduled process from the API server and the Gno indexer. It
// connects with REFERENCE_CHECKER_DATABASE_URL — a login role that is a
// member of the NOLOGIN group role `decipedia_reference_checker` — so it can
// only read article revisions and upsert content.reference_checks rows. It
// never writes articles, revisions, sessions, or notifications.
//
// Usage:
//   REFERENCE_CHECKER_DATABASE_URL=postgres://... node src/workers/reference-checker-worker.mjs [--once]
//
// Scheduling: run under cron/launchd/systemd, e.g. hourly:
//   17 * * * * cd /opt/decipedia/backend && REFERENCE_CHECKER_DATABASE_URL=... node src/workers/reference-checker-worker.mjs --once
// Or run continuously with REFERENCE_CHECK_INTERVAL_MS (default 3600000).

import pg from 'pg'
import { checkUrl, extractReferenceIdentifier } from '../services/reference-checker.mjs'
import { fetchReferenceMetadata } from '../services/reference-metadata.mjs'
import { listStaleReferences, listUncheckedReferences, upsertReferenceCheck } from '../repositories/reference-repository.mjs'

const { Pool } = pg

const databaseUrl = process.env.REFERENCE_CHECKER_DATABASE_URL
if (!databaseUrl) {
  console.error('REFERENCE_CHECKER_DATABASE_URL is required (least-privilege checker role).')
  process.exit(1)
}

const once = process.argv.includes('--once')
const batchSize = Math.min(Math.max(Number(process.env.REFERENCE_CHECK_BATCH) || 100, 1), 1000)
const concurrency = Math.min(Math.max(Number(process.env.REFERENCE_CHECK_CONCURRENCY) || 4, 1), 16)
const intervalMs = Math.max(Number(process.env.REFERENCE_CHECK_INTERVAL_MS) || 60 * 60 * 1000, 60_000)
const recheckHours = Number(process.env.REFERENCE_RECHECK_HOURS) || 0
const staleLimit = Math.min(Math.max(Number(process.env.REFERENCE_STALE_BATCH) || batchSize, 1), 1000)

const pool = new Pool({
  connectionString: databaseUrl,
  max: concurrency + 1,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
})
pool.on('error', (error) => console.error('reference-checker pool error:', error))

const db = { query: (text, values) => pool.query(text, values) }

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await fn(items[index])
    }
  }))
  return results
}

async function checkCandidate({ revisionId, url }) {
  const outcome = await checkUrl(url)
  const identifier = extractReferenceIdentifier(url)
    || (outcome.finalUrl ? extractReferenceIdentifier(outcome.finalUrl) : null)
  // Metadata lookups only run for checks that actually reached content;
  // a broken or paywalled link gains nothing from a DOI/Crossref call.
  const metadata = identifier && (outcome.status === 'reachable' || outcome.status === 'redirected')
    ? await fetchReferenceMetadata(identifier)
    : null
  await upsertReferenceCheck(db, {
    revisionId,
    url,
    status: outcome.status,
    httpStatus: outcome.httpStatus,
    finalUrl: outcome.finalUrl,
    errorCode: outcome.errorCode,
    identifierType: identifier?.type ?? null,
    identifier: identifier?.value ?? null,
    title: metadata?.title ?? null,
    publisher: metadata?.publisher ?? null,
    publishedDate: metadata?.publishedDate ?? null,
    details: outcome.details || {},
  })
  return outcome.status
}

async function runPass() {
  const unchecked = await listUncheckedReferences(db, { limit: batchSize })
  const stale = recheckHours > 0 ? await listStaleReferences(db, { olderThanHours: recheckHours, limit: staleLimit }) : []
  const candidates = [...unchecked, ...stale]
  if (!candidates.length) return { checked: 0 }
  const outcomes = await mapLimit(candidates, concurrency, checkCandidate)
  const counts = outcomes.reduce((acc, status) => ({ ...acc, [status]: (acc[status] || 0) + 1 }), {})
  console.log(`reference-checker: checked ${outcomes.length} url(s) ${JSON.stringify(counts)}`)
  return { checked: outcomes.length }
}

let activePass = null
let stopped = false
let timer = null

async function tick() {
  if (activePass || stopped) return activePass
  activePass = runPass().catch((error) => {
    console.error('reference-checker pass failed:', error)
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
  console.log(`reference-checker: polling every ${intervalMs}ms (batch=${batchSize}, concurrency=${concurrency})`)
  await tick()
  timer = setInterval(() => { void tick() }, intervalMs)
  // Keep the process alive for the interval loop; shutdown drains the active
  // pass before closing the pool so in-flight writes are not interrupted.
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
  console.error('reference-checker failed:', error)
  await pool.end().catch(() => undefined)
  process.exit(1)
})
