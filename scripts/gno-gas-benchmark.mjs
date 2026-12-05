import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const rpc = process.env.GNO_RPC_URL || 'http://127.0.0.1:36657'
const chainId = process.env.GNO_CHAIN_ID || 'dev'
const realm = process.env.GNO_REALM_PATH || 'gno.land/r/dev/articles'
const key = process.env.GNO_KEY || 'devtest'
const sizes = (process.env.GNO_BENCHMARK_SIZES || '1024,5120,10240,25600,51200')
  .split(',')
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isInteger(value) && value >= 1024 && value <= 51200)

if (!sizes.length) throw new Error('GNO_BENCHMARK_SIZES must contain byte sizes from 1024 through 51200.')

const installedBinary = join(homedir(), '.gno', 'bin', 'gnokey')
const binary = existsSync(installedBinary) ? installedBinary : 'gnokey'

function runCall(size) {
  const slug = `gas-benchmark-${size}`
  const content = `# Benchmark ${size} bytes\n\n${'x'.repeat(Math.max(0, size - 25))}`
  const args = [
    'maketx', 'call',
    '-pkgpath', realm,
    '-func', 'PublishArticle',
    '-args', slug,
    '-args', 'Gno gas benchmark',
    '-args', 'Benchmark publication',
    '-args', 'Benchmark',
    '-args', key,
    '-args', 'benchmark',
    '-args', 'https://example.com/benchmark',
    '-args', content,
    '-gas-fee', '1000000ugnot',
    '-gas-wanted', '100000000',
    '-chainid', chainId,
    '-remote', rpc,
    '-simulate', 'only',
    key,
  ]

  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code !== 0) return reject(new Error(`benchmark call failed for ${size} bytes:\n${output}`))
      const metric = (label) => {
        const match = output.match(new RegExp(`${label}:\\s+([0-9]+)`))
        return match ? Number(match[1]) : null
      }
      resolve({
        contentBytes: Buffer.byteLength(content, 'utf8'),
        gasUsed: metric('GAS USED'),
        storageDelta: metric('STORAGE DELTA'),
        totalTxCost: metric('TOTAL TX COST'),
      })
    })
  })
}

const results = []
for (const size of sizes) results.push(await runCall(size))
console.log(JSON.stringify({ rpc, chainId, realm, simulated: true, results }, null, 2))
