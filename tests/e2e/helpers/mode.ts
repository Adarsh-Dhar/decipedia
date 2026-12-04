import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'dotenv'

// Resolves which content mode the Playwright run is using, mirroring
// playwright.config.ts: E2E_CONTENT_MODE env wins, then .env.e2e.
export function isApiContentMode(): boolean {
  const override = process.env.E2E_CONTENT_MODE?.trim()
  if (override) return override === 'api'
  const envPath = resolve(process.cwd(), '.env.e2e')
  if (!existsSync(envPath)) return false
  return (parse(readFileSync(envPath)).NEXT_PUBLIC_CONTENT_MODE?.trim() || 'demo') === 'api'
}
