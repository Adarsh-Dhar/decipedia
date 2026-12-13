import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'dotenv'
import { defineConfig, devices } from '@playwright/test'

const envPath = resolve(process.cwd(), '.env.e2e')
if (!existsSync(envPath)) {
  throw new Error('Create .env.e2e from .env.e2e.example.')
}

const e2eEnv = parse(readFileSync(envPath))
const baseURL = e2eEnv.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3100'

// Optional API content mode: when NEXT_PUBLIC_CONTENT_MODE=api is set in
// .env.e2e, Playwright also boots the Node content backend against the
// database and points the Next.js dev server at it.
// E2E_CONTENT_MODE env var overrides .env.e2e so demo and API suites can be
// run independently: `E2E_CONTENT_MODE=api pnpm test:e2e`.
const contentMode = process.env.E2E_CONTENT_MODE?.trim() || e2eEnv.NEXT_PUBLIC_CONTENT_MODE?.trim() || 'demo'
const apiMode = contentMode === 'api'
// BACKEND_API_URL is the versioned API root the frontend talks to (…/v1).
const backendApiUrl = e2eEnv.BACKEND_API_URL?.trim() || 'http://127.0.0.1:4100/v1'
const backendUrl = new URL(backendApiUrl)
const backendOrigin = backendUrl.origin
const backendPort = backendUrl.port || '4100'
const databaseUrl = e2eEnv.DATABASE_URL?.trim()
if (apiMode && !databaseUrl) {
  throw new Error('API content mode e2e requires DATABASE_URL in .env.e2e (local Postgres).')
}

const nextEnv: Record<string, string> = {
  NODE_ENV: 'development',
  NEXT_PUBLIC_CONTENT_MODE: contentMode,
  NEXT_PUBLIC_ACCOUNT_MODE: e2eEnv.NEXT_PUBLIC_ACCOUNT_MODE?.trim() || 'wallet',
  // Same-origin mutation checks compare Origin to APP_ORIGIN; the e2e server
  // must advertise the Playwright base URL, not the dev default.
  APP_ORIGIN: baseURL,
}
const internalApiKey = e2eEnv.INTERNAL_API_KEY?.trim() || 'e2e-internal-key-0123456789abcdef0123456789'
nextEnv.INTERNAL_API_KEY = internalApiKey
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
    command: `env -i PATH=${JSON.stringify(process.env.PATH ?? '')} HOME=${JSON.stringify(process.env.HOME ?? '')} DATABASE_URL=${JSON.stringify(databaseUrl)} BACKEND_PORT=${JSON.stringify(backendPort)} CORS_ALLOWED_ORIGINS=${JSON.stringify(baseURL)} SESSION_SECRET=${JSON.stringify(e2eEnv.SESSION_SECRET?.trim() || 'e2e-session-secret-0123456789abcdef0123456789')} INTERNAL_API_KEY=${JSON.stringify(internalApiKey)} pnpm --filter @decipedia/backend start`,
    url: `${backendOrigin}/v1/health`,
    reuseExistingServer: true,
    timeout: 60_000,
  })
}

export default defineConfig({
  testDir: './tests/e2e',
  testIgnore: '**/staging.spec.ts',
  fullyParallel: false,
  // A single worker: the suite boots one Next.js dev server, and parallel
  // specs race on-demand route compilation, producing flaky timeouts.
  workers: 1,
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
