#!/usr/bin/env node
// pnpm setup — provisions everything needed before `pnpm dev`:
//   1. pnpm install
//   2. .env sanity checks (DATABASE_URL, SESSION_SECRET, INTERNAL_API_KEY — generated if missing)
//   3. Supabase local stack (docker) + pending migrations
//   4. Starter editorial content import (idempotent)
//   5. Local Gno realm node (gnodev) on http://127.0.0.1:26657
//
// It does NOT start the Next.js dev server, the backend, or the indexer —
// run those yourself with `pnpm dev`, `pnpm backend:dev` and
// `pnpm gno:indexer`.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, openSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { appendFile, readFile } from 'node:fs/promises'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RPC_PORT = Number(process.env.GNO_RPC_PORT || 26657)
const RPC_HOST = process.env.GNO_RPC_HOST || '127.0.0.1'

function log(step, message) {
  console.log(`\n=== ${step} ===\n${message}`)
}

function run(command, args, { cwd = root, env = process.env } = {}) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: false })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`\`${command} ${args.join(' ')}\` exited with code ${result.status}`)
  }
}

async function envValue(file, key) {
  try {
    const text = await readFile(join(root, file), 'utf8')
    const match = new RegExp(`^${key}=(.*)$`, 'm').exec(text)
    return match ? match[1].trim() : undefined
  } catch {
    return undefined
  }
}

function ensureSessionSecret() {
  return envValue('.env', 'SESSION_SECRET').then(async (existing) => {
    if (existing && Buffer.byteLength(existing) >= 32) return
    const secret = existing || randomBytes(48).toString('base64')
    const line = `\n# Signs wallet session tokens issued by the backend (see backend/.env.example).\nSESSION_SECRET=${secret}\n`
    await appendFile(join(root, '.env'), line)
    console.log(existing
      ? 'SESSION_SECRET in .env was too short — replaced with a new 64-byte secret.'
      : 'Generated SESSION_SECRET and appended it to .env.')
  })
}

function ensureInternalKey() {
  return envValue('.env', 'INTERNAL_API_KEY').then(async (existing) => {
    if (existing && Buffer.byteLength(existing) >= 32) return
    const key = existing || randomBytes(48).toString('base64')
    const line = `\n# Shared secret that authorizes the Next.js server to call backend /v1/auth/* endpoints.\nINTERNAL_API_KEY=${key}\n`
    await appendFile(join(root, '.env'), line)
    console.log(existing
      ? 'INTERNAL_API_KEY in .env was too short — replaced with a new 64-byte secret.'
      : 'Generated INTERNAL_API_KEY and appended it to .env.')
  })
}

async function waitForHttp(url, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) })
      if (res.ok) return
    } catch { /* not up yet */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 1000))
  }
  throw new Error(`${label} did not become ready at ${url} within ${Math.round(timeoutMs / 1000)}s.`)
}

async function main() {
  // 0. Docker must be running for Supabase and gnodev is optional but nice.
  const docker = spawnSync('docker', ['info'], { stdio: 'ignore' })
  if (docker.status !== 0) {
    throw new Error('Docker is not running. Start Docker Desktop (or your docker daemon), then re-run `pnpm setup`.')
  }

  // 1. Dependencies.
  log('1/5 Install dependencies', 'pnpm install')
  run('pnpm', ['install'])

  // 2. Env files.
  log('2/5 Environment', 'Checking .env files')
  if (!existsSync(join(root, '.env'))) {
    console.warn('Warning: .env is missing. Copy .env.example to .env and fill in DATABASE_URL, BACKEND_API_URL and APP_ORIGIN.')
  }
  const databaseUrl = (await envValue('.env', 'DATABASE_URL')) || (await envValue('.env.development.local', 'DATABASE_URL'))
  if (!databaseUrl) {
    console.warn('Warning: DATABASE_URL is not set in .env or .env.development.local — the backend will not start.')
  }
  await ensureSessionSecret()
  await ensureInternalKey()

  // 3. Supabase local stack + migrations.
  log('3/5 Supabase', 'Starting the local Supabase stack (first run pulls images and can take a while)')
  run('npx', ['--yes', 'supabase', 'start'])
  run('npx', ['--yes', 'supabase', 'migration', 'up'])
  console.log('Supabase is up; all migrations in supabase/migrations/ are applied.')

  // 4. Starter content (skips existing slugs).
  log('4/5 Content', 'Importing starter editorial content (idempotent)')
  run('node', ['backend/scripts/import-content.mjs'])

  // 5. Local Gno node.
  log('5/5 Gno realm', `Starting gnodev on http://${RPC_HOST}:${RPC_PORT} (detached; logs in ${tmpdir()}/decipedia-gnodev.log)`)
  const gnodev = join(homedir(), '.gno', 'bin', 'gnodev')
  const hasGnodev = existsSync(gnodev) || spawnSync('gnodev', ['--help'], { stdio: 'ignore' }).status === 0
  if (!hasGnodev) {
    console.warn('Warning: gnodev not found (expected ~/.gno/bin/gnodev). Install the Gno toolchain to run the local realm; skipping.')
  } else {
    const logPath = join(tmpdir(), 'decipedia-gnodev.log')
    const logFd = openSync(logPath, 'a')
    const child = spawn(process.execPath, ['scripts/gno-local.mjs'], {
      cwd: root,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: process.env,
    })
    child.unref()
    await waitForHttp(`http://${RPC_HOST}:${RPC_PORT}/status`, 90_000, 'Gno RPC')
    console.log(`Gno RPC is ready at http://${RPC_HOST}:${RPC_PORT} (gnodev pid ${child.pid}, log: ${logPath})`)
  }

  console.log(`
Setup complete. Next steps:
  pnpm dev            # Next.js app
  pnpm backend:dev    # content backend API (:4100)
  pnpm gno:indexer    # chain indexer (optional, needed to confirm publications)
`)
}

main().catch((error) => {
  console.error(`\nsetup failed: ${error.message}`)
  process.exit(1)
})
