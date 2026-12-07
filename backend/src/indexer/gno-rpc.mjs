// Minimal Gno.land JSON-RPC/REST client for the chain indexer.
//
// Endpoints used (same surface as `gnokey` / the gno.land REST API):
//   GET {rpcUrl}/tx?hash=<hash>        → transaction lookup by hash
//   GET {rpcUrl}/abci_query?path=<path> → ABCI query against realm state
//
// The exact response envelope differs between Gno nodes/versions, so all
// parsing below is deliberately tolerant: callers receive the decoded JSON
// and decide what to trust. Nothing here is a substitute for the checks in
// confirmation-processor.mjs — a successful HTTP response only means the
// node answered.

export class GnoRpcError extends Error {
  constructor(message, { status, body } = {}) {
    super(message)
    this.name = 'GnoRpcError'
    this.status = status
    this.body = body
  }
}

export function decodeAbciResponseData(response) {
  if (response == null || typeof response !== 'object') return null
  const candidates = [
    response.result?.response?.ResponseBase?.Data,
    response.result?.ResponseBase?.Data,
    response.response?.ResponseBase?.Data,
    response.ResponseBase?.Data,
    response.result?.response?.Value,
    response.result?.Value,
    response.value,
    response.data,
  ]
  for (const candidate of candidates) {
    if (candidate == null) continue
    if (typeof candidate === 'object') return candidate
    if (typeof candidate !== 'string' || candidate.length === 0) continue
    const trimmed = candidate.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try { return JSON.parse(trimmed) } catch { /* fall through to base64 */ }
    }
    try {
      const decoded = Buffer.from(trimmed, 'base64').toString('utf8')
      if (decoded.trim().startsWith('{') || decoded.trim().startsWith('[')) return JSON.parse(decoded)
      return decoded
    } catch {
      return trimmed
    }
  }
  return null
}

export function createGnoRpcClient({ rpcUrl, fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  if (typeof rpcUrl !== 'string') throw new Error('GNO_RPC_URL must be an http(s) URL.')
  let parsedBase
  try { parsedBase = new URL(rpcUrl) } catch { throw new Error('GNO_RPC_URL must be a valid http(s) URL.') }
  if (
    (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') ||
    parsedBase.username || parsedBase.password || parsedBase.search || parsedBase.hash
  ) {
    throw new Error('GNO_RPC_URL must be a valid http(s) URL without credentials, query parameters, or fragments.')
  }
  const base = `${parsedBase.origin}${parsedBase.pathname.replace(/\/+$/, '')}`

  async function getJson(route) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(`${base}${route}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      const text = await response.text()
      let body = null
      try { body = text ? JSON.parse(text) : null } catch { body = text }
      if (!response.ok) {
        throw new GnoRpcError(`Gno RPC request failed (${response.status}).`, { status: response.status, body })
      }
      return body
    } finally {
      clearTimeout(timeout)
    }
  }

  return {
    // Returns the decoded transaction payload for `hash`, or null when the
    // node reports the transaction is unknown/not yet indexed.
    async getTransaction(hash) {
      if (typeof hash !== 'string' || hash.trim().length === 0) {
        throw new Error('A transaction hash is required.')
      }
      let value = hash.trim()
      if (/^[0-9a-f]{64}$/i.test(value)) value = `0x${value.toLowerCase()}`
      else if (!value.startsWith('0x') && !value.startsWith('"')) value = `"${value}"`
      const url = new URL('/tx', base)
      url.searchParams.set('hash', value)
      const body = await getJson(url.pathname + url.search)
      // A JSON-RPC error (for example -32603 "Could not find tx result") means
      // the transaction is not indexed yet, not that the lookup failed.
      if (body && typeof body === 'object' && body.error) return null
      return body
    },

    async status() {
      return getJson('/status')
    },

    // Queries realm state at `path` (e.g. the deployed article realm path).
    // Returns the decoded ABCI query response.
    async queryState(path) {
      if (typeof path !== 'string' || path.trim().length === 0) {
        throw new Error('A state query path is required.')
      }
      return getJson(`/abci_query?path=${encodeURIComponent(path.trim())}`)
    },

    // Runs the realm's Render("") through vm/qrender. The ABCI response carries
    // the rendered bytes base64-encoded in ResponseBase.Data.
    async renderRealm(pkgPath, renderPath = '') {
      if (typeof pkgPath !== 'string' || pkgPath.trim().length === 0) {
        throw new Error('A realm package path is required.')
      }
      const data = Buffer.from(`${pkgPath.trim()}:${renderPath || ''}`, 'utf8').toString('base64')
      const url = new URL('/abci_query', base)
      url.searchParams.set('path', 'vm/qrender')
      url.searchParams.set('data', data)
      const response = await getJson(url.pathname + url.search)
      return decodeAbciResponseData(response)
    },
  }
}
