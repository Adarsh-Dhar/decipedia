#!/usr/bin/env node
// Gno chain indexer worker.
//
// Polls content.article_revisions for 'pending' revisions that carry a
// transaction hash, verifies each against the configured Gno RPC and realm
// state, and records the outcome through the trusted recordChainConfirmation
// path (activity event + author notification included).
//
// Required environment:
//   DATABASE_URL          Postgres connection — use the decipedia_indexer
//                         login role in production (see
//                         supabase/migrations/20261208000000_backend_roles.sql).
//   GNO_REALM_PATH        Deployed article realm path, e.g.
//                         gno.land/r/decipedia/articles.
//
// Optional environment:
//   GNO_RPC_URL                 Gno node RPC base URL. Default: https://gno.land
//   GNO_INDEXER_STATE_PATH      ABCI query path template exposing the on-chain
//                               record per revision. Supports {slug} and
//                               {revisionId} placeholders. Default: the realm
//                               path itself.
//   GNO_INDEXER_INTERVAL_MS     Poll interval. Default: 15000.
//   GNO_INDEXER_BATCH_SIZE      Max revisions per pass. Default: 25.
//   GNO_INDEXER_ONCE=1          Run a single pass and exit (for cron/jobs).
//
// Realm contract note: the publication-side realm function names and state
// layout are not finalized (openapi/API_CONTRACT_HANDOFF.md). This worker
// verifies (a) the transaction exists and executed successfully and (b) the
// queried realm state contains the revision's stored content_hash. Adjust
// GNO_INDEXER_STATE_PATH once the deployed realm's queryable state layout is
// confirmed.

import pg from 'pg'
import { createGnoRpcClient } from '../src/indexer/gno-rpc.mjs'
import { processPendingConfirmations } from '../src/indexer/confirmation-processor.mjs'

const databaseUrl = process.env.DATABASE_URL
const realmPath = process.env.GNO_REALM_PATH
if (!databaseUrl) {
  console.error('gno-indexer: DATABASE_URL is required.')
  process.exit(1)
}
if (!realmPath) {
  console.error('gno-indexer: GNO_REALM_PATH is required (deployed article realm path).')
  process.exit(1)
}

const rpcUrl = process.env.GNO_RPC_URL || 'https://gno.land'
const intervalMs = Number(process.env.GNO_INDEXER_INTERVAL_MS || 15_000)
const batchSize = Number(process.env.GNO_INDEXER_BATCH_SIZE || 25)
const once = process.env.GNO_INDEXER_ONCE === '1'
const statePathTemplate = process.env.GNO_INDEXER_STATE_PATH || null

const rpc = createGnoRpcClient({ rpcUrl })
const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })

function resolveStatePath(revision) {
  if (!statePathTemplate) return realmPath
  return statePathTemplate
    .replaceAll('{slug}', encodeURIComponent(revision.articleSlug || ''))
    .replaceAll('{revisionId}', encodeURIComponent(revision.revisionId))
}

let running = false
let stopped = false

async function tick() {
  if (running || stopped) return
  running = true
  const client = await pool.connect()
  try {
    const summary = await processPendingConfirmations(client, {
      rpc,
      realmPath,
      resolveStatePath,
      limit: batchSize,
    })
    if (summary.scanned > 0) {
      console.log(`gno-indexer: scanned=${summary.scanned} confirmed=${summary.confirmed} rejected=${summary.rejected} retried=${summary.retried} failed=${summary.failed}`)
    }
  } catch (error) {
    console.error('gno-indexer: pass failed:', error?.message || error)
  } finally {
    client.release()
    running = false
  }
}

async function shutdown() {
  stopped = true
  await pool.end().catch(() => {})
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

console.log(`gno-indexer: polling ${rpcUrl} realm=${realmPath} every ${intervalMs}ms`)
await tick()
if (!once) {
  setInterval(tick, intervalMs)
  // Keep the process alive for the interval loop.
  await new Promise(() => {})
}
await pool.end()
