import { fileURLToPath } from 'node:url'
import path from 'node:path'
import dotenv from 'dotenv'
import { createApiServer } from './app.mjs'
import { createSupabaseJwtVerifier } from './auth/supabase-jwt.mjs'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
dotenv.config({ path: path.join(projectRoot, '.env.development.local'), quiet: true })

const supabaseUrlValue = process.env.SUPABASE_URL
if (!supabaseUrlValue) throw new Error('SUPABASE_URL is required to start the backend.')

const supabaseUrl = new URL(supabaseUrlValue)
if (supabaseUrl.protocol !== 'https:' && supabaseUrl.hostname !== '127.0.0.1' && supabaseUrl.hostname !== 'localhost') {
  throw new Error('SUPABASE_URL must use HTTPS.')
}

const issuer = process.env.SUPABASE_JWT_ISSUER || new URL('/auth/v1', supabaseUrl).toString().replace(/\/$/, '')
const audience = process.env.SUPABASE_JWT_AUDIENCE || 'authenticated'
const jwksUrl = new URL('/auth/v1/.well-known/jwks.json', supabaseUrl).toString()
const port = Number(process.env.BACKEND_PORT || process.env.PORT || 3100)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('BACKEND_PORT must be a valid TCP port.')

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || 'http://localhost:3000')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

const server = createApiServer({
  verifyAccessToken: createSupabaseJwtVerifier({ jwksUrl, issuer, audience }),
  allowedOrigins,
})

server.listen(port, '0.0.0.0', () => {
  console.log(`Decipedia backend listening on port ${port}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => process.exit(0)))
}
