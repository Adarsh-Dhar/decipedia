import { fileURLToPath } from 'node:url'
import path from 'node:path'
import dotenv from 'dotenv'
import { createApiServer } from './app.mjs'
import { createSessionVerifier } from './auth/session-token.mjs'
import { createSessionStore } from './auth/session-store.mjs'
import { createGnoRpcClient } from './indexer/gno-rpc.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// Environment must be loaded before ./db/pool.mjs is imported: that module
// validates DATABASE_URL at module evaluation time. The backend reads the
// repo-root .env (shared with the Next.js app), then .env.development.local,
// and finally backend/.env.local, which overrides earlier files for
// backend-only settings.
dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true })
dotenv.config({ path: path.join(projectRoot, '.env.development.local'), quiet: true })
dotenv.config({ path: path.join(projectRoot, 'backend', '.env.local'), quiet: true, override: true })

const { checkDatabase, pool } = await import('./db/pool.mjs')
const sessions = createSessionStore({ query: (text, values) => pool.query(text, values) })

const port = Number(process.env.BACKEND_PORT || process.env.PORT || 4100)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('BACKEND_PORT must be a valid TCP port.')

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || 'http://localhost:3100')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required to start the backend.')

await checkDatabase()

const sessionSecret = process.env.SESSION_SECRET
if (!sessionSecret) throw new Error('SESSION_SECRET is required (>= 32 bytes).')
const internalKey = process.env.INTERNAL_API_KEY
if (!internalKey) throw new Error('INTERNAL_API_KEY is required (>= 32 bytes).')
// Viewer-dedup hashes must stay stable across restarts and instances; a
// process-local fallback would reset deduplication on every deploy, so
// production refuses to start without an explicit secret.
if (process.env.NODE_ENV === 'production' && !process.env.ANALYTICS_HASH_SECRET) {
  throw new Error('ANALYTICS_HASH_SECRET is required in production.')
}
const realmPath = process.env.GNO_REALM_PATH || process.env.GNO_ARTICLE_REALM

const server = createApiServer({
  verifyAccessToken: createSessionVerifier({
    secret: sessionSecret,
    isSessionActive: (id, address) => sessions.isActive(id, address),
  }),
  allowedOrigins,
  auth: {
    sessionSecret,
    internalKey,
    chainId: process.env.GNO_CHAIN_ID,
    realmPath,
    rpc: createGnoRpcClient({ rpcUrl: process.env.GNO_RPC_URL }),
  },
  publication: {
    chainId: process.env.GNO_CHAIN_ID,
    rpcUrl: process.env.GNO_RPC_URL,
    realmPath,
    explorerTransactionUrl: process.env.GNO_TX_EXPLORER_URL,
  },
  db: { query: (text, values) => pool.query(text, values), withTransaction: async (callback) => {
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
  } },
})

server.listen(port, '0.0.0.0', () => {
  console.log(`Decipedia backend listening on port ${port}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(async () => {
    await pool.end()
    process.exit(0)
  }))
}
