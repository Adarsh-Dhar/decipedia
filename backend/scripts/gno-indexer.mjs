#!/usr/bin/env node
// Gno chain indexer worker.
//
// Polls content.publication_intents for submitted/indexing intents that carry
// a transaction hash, independently verifies each against the configured Gno
// RPC (/tx lookup plus the realm Render() state), and only then indexes the
// confirmed article/revision through publishConfirmedPublication.
//
// Required environment:
//   DATABASE_URL          Postgres connection — use the decipedia_indexer
//                         login role in production (see
//                         supabase/migrations/20261208000000_backend_roles.sql
//                         and 20261209000000_publication_intents.sql).
//   GNO_CHAIN_ID          Expected chain id, e.g. dev or onyx-1.
//   GNO_REALM_PATH        Deployed article realm path, e.g.
//                         gno.land/r/dev/articles (GNO_ARTICLE_REALM also
//                         accepted as a fallback).
//
// Optional environment:
//   GNO_RPC_URL              Gno node RPC base URL. No default is assumed;
//                            set the environment's RPC explicitly.
//   GNO_INDEXER_INTERVAL_MS  Poll interval. Default: 15000.
//   GNO_INDEXER_BATCH_SIZE   Max intents per pass. Default: 25.
//   GNO_INDEXER_ONCE=1       Run a single pass and exit (for cron/jobs).

import pg from 'pg'
import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGnoRpcClient } from '../src/indexer/gno-rpc.mjs'
import { processPublicationIntents } from '../src/indexer/confirmation-processor.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true })
dotenv.config({ path: path.join(projectRoot, '.env.development.local'), quiet: true })
dotenv.config({ path: path.join(projectRoot, 'backend', '.env.local'), quiet: true, override: true })

const databaseUrl = process.env.DATABASE_URL
const chainId = process.env.GNO_CHAIN_ID
const realmPath = process.env.GNO_REALM_PATH || process.env.GNO_ARTICLE_REALM
const rpcUrl = process.env.GNO_RPC_URL
if (!databaseUrl) {
  console.error('gno-indexer: DATABASE_URL is required.')
  process.exit(1)
}
if (!chainId) {
  console.error('gno-indexer: GNO_CHAIN_ID is required (for example dev or onyx-1).')
  process.exit(1)
}
if (!realmPath) {
  console.error('gno-indexer: GNO_REALM_PATH (or GNO_ARTICLE_REALM) is required (deployed article realm path).')
  process.exit(1)
}
if (!rpcUrl) {
  console.error('gno-indexer: GNO_RPC_URL is required.')
  process.exit(1)
}

const intervalMs = Number(process.env.GNO_INDEXER_INTERVAL_MS || 15_000)
const batchSize = Number(process.env.GNO_INDEXER_BATCH_SIZE || 25)
const once = process.env.GNO_INDEXER_ONCE === '1'

const rpc = createGnoRpcClient({ rpcUrl })
const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = {
  query: (text, values) => pool.query(text, values),
  withTransaction: async (callback) => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await callback(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  },
}

let running = false
let stopped = false

async function tick() {
  if (running || stopped) return
  running = true
  try {
    const summary = await processPublicationIntents(db, {
      rpc,
      realmPath,
      chainId,
      limit: batchSize,
    })
    if (summary.scanned > 0) {
      console.log(`gno-indexer: scanned=${summary.scanned} confirmed=${summary.confirmed} rejected=${summary.rejected} retried=${summary.retried} expired=${summary.expired} failed=${summary.failed}`)
    }
  } catch (error) {
    console.error('gno-indexer: pass failed:', error?.message || error)
  } finally {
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

console.log(`gno-indexer: polling ${rpcUrl} chain=${chainId} realm=${realmPath} every ${intervalMs}ms`)
await tick()
if (!once) {
  setInterval(tick, intervalMs)
  // Keep the process alive for the interval loop.
  await new Promise(() => {})
}
await pool.end()
