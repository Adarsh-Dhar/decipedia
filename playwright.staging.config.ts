import { defineConfig, devices } from '@playwright/test'

const baseURL = process.env.STAGING_BASE_URL?.trim()
if (!baseURL) throw new Error('STAGING_BASE_URL is required for staging E2E tests.')

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'staging.spec.ts',
  forbidOnly: true,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: { baseURL, trace: 'retain-on-failure', ...devices['Desktop Chrome'] },
})
