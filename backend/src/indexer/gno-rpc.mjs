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

export function createGnoRpcClient({ rpcUrl, fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  if (typeof rpcUrl !== 'string' || !/^https?:\/\//.test(rpcUrl)) {
    throw new Error('GNO_RPC_URL must be an http(s) URL.')
  }
  const base = rpcUrl.replace(/\/+$/, '')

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
      return getJson(`/tx?hash=${encodeURIComponent(hash.trim())}`)
    },

    // Queries realm state at `path` (e.g. the deployed article realm path).
    // Returns the decoded ABCI query response.
    async queryState(path) {
      if (typeof path !== 'string' || path.trim().length === 0) {
        throw new Error('A state query path is required.')
      }
      return getJson(`/abci_query?path=${encodeURIComponent(path.trim())}`)
    },
  }
}
