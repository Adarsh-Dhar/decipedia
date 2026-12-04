import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'dotenv'
import { defineConfig, devices } from '@playwright/test'

const envPath = resolve(process.cwd(), '.env.e2e')
if (!existsSync(envPath)) {
  throw new Error('Create .env.e2e from .env.e2e.example and use only values from the local `supabase status` output.')
}

const e2eEnv = parse(readFileSync(envPath))
const supabaseUrl = e2eEnv.NEXT_PUBLIC_SUPABASE_URL
const supabasePublicKey =
  e2eEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  e2eEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
const baseURL = e2eEnv.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3100'
const mailpitUrl = e2eEnv.MAILPIT_URL ?? 'http://127.0.0.1:54324'
process.env.MAILPIT_URL = mailpitUrl
const localSupabaseHost = supabaseUrl ? new URL(supabaseUrl).hostname : ''

if (!supabaseUrl || !supabasePublicKey || !['localhost', '127.0.0.1'].includes(localSupabaseHost)) {
  throw new Error('E2E tests require a local Supabase URL and public key from `supabase status`; hosted projects are not allowed.')
}

// Optional API content mode: when NEXT_PUBLIC_CONTENT_MODE=api is set in
// .env.e2e, Playwright also boots the Node content backend against the local
// Supabase Postgres and points the Next.js dev server at it.
// E2E_CONTENT_MODE env var overrides .env.e2e so demo and API suites can be
// run independently: `E2E_CONTENT_MODE=api pnpm test:e2e`.
const contentMode = process.env.E2E_CONTENT_MODE?.trim() || e2eEnv.NEXT_PUBLIC_CONTENT_MODE?.trim() || 'demo'
const apiMode = contentMode === 'api'
// BACKEND_API_URL is the versioned API root the frontend talks to (…/v1).
const backendApiUrl = e2eEnv.BACKEND_API_URL?.trim() || 'http://127.0.0.1:4100/v1'
const backendOrigin = new URL(backendApiUrl).origin
const backendPort = new URL(backendApiUrl).port || '4100'
const databaseUrl = e2eEnv.DATABASE_URL?.trim()
if (apiMode && !databaseUrl) {
  throw new Error('API content mode e2e requires DATABASE_URL in .env.e2e (local Supabase Postgres).')
}

const nextEnv: Record<string, string> = {
  NODE_ENV: 'development',
  NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabasePublicKey,
  NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL: `${baseURL}/auth/callback`,
  NEXT_PUBLIC_CONTENT_MODE: contentMode,
}
if (apiMode) nextEnv.BACKEND_API_URL = backendApiUrl

const webServers = [
  {
    command: `env -i PATH=${JSON.stringify(process.env.PATH ?? '')} HOME=${JSON.stringify(process.env.HOME ?? '')} ${Object.entries(nextEnv).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(' ')} pnpm exec next dev --port 3100`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
]

if (apiMode) {
  webServers.push({
    command: `env -i PATH=${JSON.stringify(process.env.PATH ?? '')} HOME=${JSON.stringify(process.env.HOME ?? '')} DATABASE_URL=${JSON.stringify(databaseUrl)} SUPABASE_URL=${JSON.stringify(supabaseUrl)} SUPABASE_JWT_ISSUER=${JSON.stringify(`${supabaseUrl}/auth/v1`)} BACKEND_PORT=${JSON.stringify(backendPort)} CORS_ALLOWED_ORIGINS=${JSON.stringify(baseURL)} pnpm --filter @decipedia/backend start`,
    url: `${backendOrigin}/v1/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  })
}

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: webServers,
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
