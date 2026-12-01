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
  webServer: {
    command: `env -i PATH=${JSON.stringify(process.env.PATH ?? '')} HOME=${JSON.stringify(process.env.HOME ?? '')} NODE_ENV=development NEXT_PUBLIC_SUPABASE_URL=${JSON.stringify(supabaseUrl)} NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${JSON.stringify(supabasePublicKey)} NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL=${JSON.stringify(`${baseURL}/auth/callback`)} pnpm exec next dev --port 3100`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: 'development',
      NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabasePublicKey,
      NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL: `${baseURL}/auth/callback`,
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
