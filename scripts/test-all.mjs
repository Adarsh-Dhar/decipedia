#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'dotenv'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
const gnoSourceUrl = 'https://github.com/gnolang/gno.git'
const argv = process.argv.slice(2)

function usage() {
  console.log(`Usage: pnpm test:all [options]

Note: DB-backed backend suites run only when DECIPEDIA_TEST_DATABASE_URL is set
(DATABASE_URL also enables the content API suite).

Options:
  --skip-backend       Skip backend tests
  --skip-frontend      Skip frontend tests
  --skip-gno           Skip Gno realm tests
  --skip-e2e           Skip Playwright e2e tests
  --e2e=demo|api|both  Choose e2e mode (default: both)
  --gnoroot=PATH       Use a specific Gno source checkout for GNOROOT
  --staging            Also run staging smoke tests (requires STAGING_BASE_URL)
  --continue-on-error  Run remaining suites after a failure
  --help               Show this help`)
}

if (argv.includes('--help') || argv.includes('-h')) {
  usage()
  process.exit(0)
}

const flags = new Set(argv.filter((arg) => arg.startsWith('--')))
const e2eOption = argv.find((arg) => arg.startsWith('--e2e='))
const e2eMode = e2eOption ? e2eOption.slice('--e2e='.length) : 'both'
const gnorootOption = argv.find((arg) => arg.startsWith('--gnoroot='))
if (!['demo', 'api', 'both'].includes(e2eMode)) {
  console.error(`Invalid --e2e value: ${e2eMode}`)
  usage()
  process.exit(1)
}

const continueOnError = flags.has('--continue-on-error')
const results = []
let failed = false

function record(name, ok) {
  results.push({ name, ok })
  if (!ok) failed = true
}

function fail(name, error) {
  console.error(`\n=== ${name} ===`)
  console.error(error instanceof Error ? error.message : String(error))
  record(name, false)
}

function run(name, args, env = process.env) {
  if (failed && !continueOnError) return false
  console.log(`\n=== ${name} ===`)
  console.log(`$ ${pnpm} ${args.join(' ')}`)
  const result = spawnSync(pnpm, args, { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' })
  const ok = !result.error && result.status === 0
  if (result.error) console.error(result.error.message)
  record(name, ok)
  return ok
}

function usableGnoroot(dir) {
  return typeof dir === 'string'
    && existsSync(join(dir, 'gnovm', 'stdlibs', 'strconv'))
    && existsSync(join(dir, 'gnovm', 'stdlibs', 'strings'))
    && existsSync(join(dir, 'gnovm', 'stdlibs', 'unicode', 'utf16'))
}

function cloneGnoroot(target) {
  console.log(`No usable GNOROOT found; cloning ${gnoSourceUrl} into ${target}`)
  const result = spawnSync('git', ['clone', '--depth', '1', gnoSourceUrl, target], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`git clone failed with exit code ${result.status}.`)
}

function resolveGnoroot() {
  if (gnorootOption) {
    const dir = gnorootOption.slice('--gnoroot='.length)
    if (!usableGnoroot(dir)) throw new Error(`GNOROOT ${dir || '(empty)'} is not usable; expected a full gno checkout with gnovm/stdlibs.`)
    return dir
  }
  if (usableGnoroot(process.env.GNOROOT)) return process.env.GNOROOT
  for (const candidate of ['/tmp/gno-source', join(root, '.gno-source'), join(homedir(), 'gno'), join(homedir(), 'Documents', 'gno')]) {
    if (usableGnoroot(candidate)) return candidate
  }
  const local = join(root, '.gno-source')
  if (existsSync(local)) throw new Error(`GNOROOT candidate ${local} exists but is incomplete; remove it or pass --gnoroot=PATH.`)
  cloneGnoroot(local)
  if (usableGnoroot(local)) return local
  throw new Error(`Cloned ${local} but it is still not a usable GNOROOT.`)
}

function gnoEnv() {
  const gnoroot = resolveGnoroot()
  if (!gnoroot) {
    throw new Error('GNOROOT is not usable. Install the Gno toolchain or clone https://github.com/gnolang/gno and point GNOROOT at the checkout.')
  }
  const gnoBin = join(homedir(), '.gno', 'bin')
  const path = existsSync(gnoBin) ? `${gnoBin}${delimiter}${process.env.PATH ?? ''}` : process.env.PATH
  return { ...process.env, PATH: path, GNOROOT: gnoroot }
}

function ensureE2eEnv() {
  const target = join(root, '.env.e2e')
  if (existsSync(target)) return target
  const example = join(root, '.env.e2e.example')
  if (!existsSync(example)) throw new Error('.env.e2e.example is missing.')
  copyFileSync(example, target)
  console.log('.env.e2e was missing; copied .env.e2e.example.')
  return target
}

function e2eEnvValues() {
  return parse(readFileSync(ensureE2eEnv(), 'utf8'))
}

function databaseTarget(databaseUrl) {
  const url = new URL(databaseUrl)
  return { host: url.hostname, port: Number(url.port || 5432) }
}

function canConnect(host, port, timeoutMs = 2000) {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ host, port })
    const finish = (ok) => {
      socket.destroy()
      resolvePromise(ok)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

function urlPort(url) {
  return Number(url.port || (url.protocol === 'https:' ? 443 : 80))
}

async function assertPortFree(label, host, port, timeoutMs = 750) {
  if (await canConnect(host, port, timeoutMs)) {
    throw new Error(`${label} is already running at ${host}:${port}. Stop it before running Playwright e2e.`)
  }
}

async function checkApiE2eDatabase() {
  const env = e2eEnvValues()
  const databaseUrl = env.DATABASE_URL?.trim()
  if (!databaseUrl) throw new Error('.env.e2e is missing DATABASE_URL; API e2e cannot start the backend.')
  let target
  try {
    target = databaseTarget(databaseUrl)
  } catch {
    throw new Error('DATABASE_URL in .env.e2e is not a valid URL.')
  }
  if (!(await canConnect(target.host, target.port))) {
    throw new Error(`Cannot reach Postgres at ${target.host}:${target.port}. Start local Supabase with \`pnpm exec supabase start\` or run \`pnpm setup\`.`)
  }

  const backendApiUrl = env.BACKEND_API_URL?.trim() || 'http://127.0.0.1:4100/v1'
  let backend
  try {
    backend = new URL(backendApiUrl)
  } catch {
    throw new Error('BACKEND_API_URL in .env.e2e is not a valid URL.')
  }
  if (await canConnect(backend.hostname, urlPort(backend), 750)) {
    const healthUrl = `${backend.origin}/v1/health`
    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(3000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
    } catch (error) {
      throw new Error(`The content backend is running at ${backend.origin} but ${healthUrl} is not healthy (${error.message}). Stop it or fix it before API e2e.`)
    }
  }
}

async function assertE2ePortsFree() {
  await assertPortFree('A Next dev server', '127.0.0.1', 5500)
  const env = e2eEnvValues()
  const baseUrl = new URL(env.PLAYWRIGHT_BASE_URL?.trim() || 'http://127.0.0.1:3100')
  await assertPortFree('The Playwright base URL', baseUrl.hostname, urlPort(baseUrl))
}

async function main() {
  if (!flags.has('--skip-backend')) run('backend tests', ['backend:test'])
  if (!flags.has('--skip-frontend')) run('frontend tests', ['test'])

  if (!flags.has('--skip-gno')) {
    try {
      run('gno tests', ['gno:test'], gnoEnv())
    } catch (error) {
      fail('gno tests', error)
    }
  }

  if (!flags.has('--skip-e2e')) {
    try {
      ensureE2eEnv()
      await assertE2ePortsFree()
    } catch (error) {
      fail('e2e setup', error)
    }

    if (e2eMode !== 'api' && !(failed && !continueOnError)) {
      run('e2e demo', ['test:e2e'], { ...process.env, E2E_CONTENT_MODE: 'demo' })
    }

    if (e2eMode !== 'demo' && !(failed && !continueOnError)) {
      try {
        await checkApiE2eDatabase()
        run('e2e api', ['test:e2e'], { ...process.env, E2E_CONTENT_MODE: 'api' })
      } catch (error) {
        fail('e2e api setup', error)
      }
    }
  }

  if (flags.has('--staging')) {
    if (process.env.STAGING_BASE_URL?.trim()) {
      run('staging e2e', ['test:e2e:staging'])
    } else {
      fail('staging e2e', new Error('STAGING_BASE_URL is not set.'))
    }
  }

  console.log('\n=== test:all summary ===')
  for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}`)
  if (failed) {
    console.error('test:all failed.')
    process.exitCode = 1
  } else {
    console.log('test:all passed.')
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
