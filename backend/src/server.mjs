import { fileURLToPath } from 'node:url'
import path from 'node:path'
import dotenv from 'dotenv'
import { createApiServer } from './app.mjs'
import { createSupabaseJwtVerifier } from './auth/supabase-jwt.mjs'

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

const supabaseUrlValue = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
if (!supabaseUrlValue) throw new Error('SUPABASE_URL is required to start the backend.')

const supabaseUrl = new URL(supabaseUrlValue)
if (supabaseUrl.protocol !== 'https:' && supabaseUrl.hostname !== '127.0.0.1' && supabaseUrl.hostname !== 'localhost') {
  throw new Error('SUPABASE_URL must use HTTPS.')
}

const issuer = process.env.SUPABASE_JWT_ISSUER || new URL('/auth/v1', supabaseUrl).toString().replace(/\/$/, '')
const audience = process.env.SUPABASE_JWT_AUDIENCE || 'authenticated'
const jwksUrl = new URL('/auth/v1/.well-known/jwks.json', supabaseUrl).toString()
const port = Number(process.env.BACKEND_PORT || process.env.PORT || 4100)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('BACKEND_PORT must be a valid TCP port.')

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || 'http://localhost:3100')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required to start the backend.')

await checkDatabase()

const server = createApiServer({
  verifyAccessToken: createSupabaseJwtVerifier({ jwksUrl, issuer, audience }),
  allowedOrigins,
  publication: {
    chainId: process.env.GNO_CHAIN_ID,
    rpcUrl: process.env.GNO_RPC_URL,
    realmPath: process.env.GNO_REALM_PATH || process.env.GNO_ARTICLE_REALM,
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
