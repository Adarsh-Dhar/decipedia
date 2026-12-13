import { createHmac, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { parse } from 'dotenv'
import type { BrowserContext } from '@playwright/test'

// Mints real backend session tokens for API-mode e2e. The backend verifies
// the HMAC token AND requires a live content.auth_sessions row, so each login
// inserts a session directly into the e2e database and sets the deci_session
// cookie the Next.js proxy forwards as a bearer token.

const require = createRequire(resolve(process.cwd(), 'backend/package.json'))
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Pool } = require('pg') as {
  Pool: new (options: { connectionString: string; max: number }) => {
    query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
    connect: () => Promise<{
      query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
      release: () => void
    }>
    end: () => Promise<void>
  }
}

const SESSION_COOKIE = 'deci_session'
const SESSION_AUDIENCE = 'decipedia-api'

function e2eEnv() {
  // .env.e2e wins; .env fills gaps so sessions also work against a backend dev
  // server started from the repo .env (Playwright reuses a healthy :4100).
  const envPath = resolve(process.cwd(), '.env.e2e')
  const rootEnvPath = resolve(process.cwd(), '.env')
  return {
    ...(existsSync(rootEnvPath) ? parse(readFileSync(rootEnvPath)) : {}),
    ...(existsSync(envPath) ? parse(readFileSync(envPath)) : {}),
  }
}

export function e2eBaseUrl() {
  return e2eEnv().PLAYWRIGHT_BASE_URL?.trim() || 'http://127.0.0.1:3100'
}

// Valid bech32-shaped g1 addresses (charset excludes 1, b, i, o).
export function e2eWallet(letter: string) {
  return `g1${letter.repeat(38)}`
}

const b64u = (value: string) => Buffer.from(value).toString('base64url')

export function mintSessionToken(address: string, sessionId: string, secret: string) {
  const iat = Math.floor(Date.now() / 1000)
  const body = b64u(JSON.stringify({ sub: address, sid: sessionId, aud: SESSION_AUDIENCE, iat, exp: iat + 3600 }))
  const signature = createHmac('sha256', secret).update(body).digest('base64url')
  return `${body}.${signature}`
}

export type CommunityFixture = {
  pool: InstanceType<typeof Pool>
  login: (context: BrowserContext, address: string) => Promise<void>
  destroy: () => Promise<void>
}

export async function createCommunityFixture(): Promise<CommunityFixture> {
  const env = e2eEnv()
  const databaseUrl = env.DATABASE_URL?.trim()
  const secret = env.SESSION_SECRET?.trim() || 'e2e-session-secret-0123456789abcdef0123456789'
  if (!databaseUrl) throw new Error('DATABASE_URL is required in .env.e2e for authenticated e2e.')
  const pool = new Pool({ connectionString: databaseUrl, max: 2 })

  async function login(context: BrowserContext, address: string) {
    const sessionId = randomUUID()
    await pool.query(
      `insert into content.auth_sessions (id, address, expires_at) values ($1::uuid, $2, now() + interval '1 day')`,
      [sessionId, address],
    )
    const token = mintSessionToken(address, sessionId, secret)
    await context.addCookies([{ name: SESSION_COOKIE, value: token, url: e2eBaseUrl(), httpOnly: true, sameSite: 'Lax' }])
  }

  return {
    pool,
    login,
    async destroy() {
      await pool.query(`delete from content.auth_sessions where address ~ '^g1[e-fcd]{38}$'`)
      await pool.end()
    },
  }
}
