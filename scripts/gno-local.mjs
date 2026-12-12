import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { createConnection } from 'node:net'
import { join } from 'node:path'

// gnodev needs GNOROOT pointing at a gno source checkout for the VM stdlibs.
// The install script bakes in a CI path, so resolve a usable checkout when
// GNOROOT is unset or stale.
function resolveGnoroot() {
  const usable = (dir) => typeof dir === 'string'
    && existsSync(join(dir, 'gnovm', 'stdlibs', 'strconv'))
    && existsSync(join(dir, 'gnovm', 'stdlibs', 'strings'))
    && existsSync(join(dir, 'gnovm', 'stdlibs', 'unicode', 'utf16'))
  if (usable(process.env.GNOROOT)) return process.env.GNOROOT
  for (const candidate of ['/tmp/gno-source', join(process.cwd(), '.gno-source'), join(homedir(), 'gno'), join(homedir(), 'Documents', 'gno')]) {
    if (usable(candidate)) return candidate
  }
  return process.env.GNOROOT
}
const gnoroot = resolveGnoroot()

// 26657 is Adena's built-in Local network endpoint.
const rpcPort = Number(process.env.GNO_RPC_PORT || 26657)
const webPort = Number(process.env.GNO_WEB_PORT || 8889)
const rpcHost = process.env.GNO_RPC_HOST || '127.0.0.1'
const webHost = process.env.GNO_WEB_HOST || '127.0.0.1'

function isListening(host, port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port })
    const finish = (listening) => {
      socket.destroy()
      resolve(listening)
    }
    socket.setTimeout(750, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

if (await isListening(rpcHost, rpcPort)) {
  console.log(`Gno local RPC is already running at http://${rpcHost}:${rpcPort}; reusing it.`)
  console.log(`GnoWeb should be available at http://${webHost}:${webPort}.`)
  process.exit(0)
}

const installedBinary = join(homedir(), '.gno', 'bin', 'gnodev')
const binary = existsSync(installedBinary) ? installedBinary : 'gnodev'
const child = spawn(binary, [
  'local',
  '-chain-id', 'dev',
  '-node-rpc-listener', `${rpcHost}:${rpcPort}`,
  '-web-listener', `${webHost}:${webPort}`,
], { cwd: join(process.cwd(), 'decipedia-gno'), stdio: 'inherit', env: { ...process.env, ...(gnoroot ? { GNOROOT: gnoroot } : {}) } })

child.once('error', (error) => {
  console.error(`Unable to start gnodev: ${error.message}`)
  process.exit(1)
})
child.once('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0))
})
