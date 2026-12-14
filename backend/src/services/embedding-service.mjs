// Embedding provider client.
//
// OpenAI-compatible /embeddings API, configured entirely through env:
//   EMBEDDING_API_URL    e.g. https://api.openai.com/v1   (required to enable)
//   EMBEDDING_API_KEY    bearer token                      (required to enable)
//   EMBEDDING_MODEL      e.g. text-embedding-3-large       (required to enable)
//   EMBEDDING_DIMENSIONS output width; must match the
//                        content.article_embeddings column (default 1024)
//   EMBEDDING_TIMEOUT_MS request timeout (default 20000)
//
// When unconfigured, embed() returns null and callers degrade gracefully —
// semantic search reports itself unavailable instead of failing.

const DEFAULT_DIMENSIONS = 1024
const DEFAULT_TIMEOUT_MS = 20_000
const MAX_BATCH = 96

export function embeddingConfig(env = process.env) {
  const apiUrl = (env.EMBEDDING_API_URL || '').trim().replace(/\/+$/, '')
  const apiKey = (env.EMBEDDING_API_KEY || '').trim()
  const model = (env.EMBEDDING_MODEL || '').trim()
  const dimensions = Number(env.EMBEDDING_DIMENSIONS) || DEFAULT_DIMENSIONS
  const timeoutMs = Number(env.EMBEDDING_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  const enabled = Boolean(apiUrl && apiKey && model)
  return { enabled, apiUrl, apiKey, model, dimensions, timeoutMs }
}

export function createEmbedder(env = process.env, { fetchImpl = fetch } = {}) {
  const config = embeddingConfig(env)

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  // Transient provider failures (network errors, 429, 5xx) are retried with
  // exponential backoff; other 4xx responses fail immediately.
  async function requestEmbeddings(inputs, attempt = 0) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs)
    try {
      const response = await fetchImpl(`${config.apiUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({ model: config.model, input: inputs, dimensions: config.dimensions }),
        signal: controller.signal,
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        const retryable = response.status === 429 || response.status >= 500
        if (retryable && attempt < 2) {
          await sleep(400 * 2 ** attempt)
          return requestEmbeddings(inputs, attempt + 1)
        }
        throw new Error(`Embedding provider returned ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
      }
      const body = await response.json()
      const data = Array.isArray(body?.data) ? body.data : []
      if (data.length !== inputs.length) throw new Error('Embedding provider returned an unexpected result count.')
      const ordered = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      return ordered.map((item) => {
        const embedding = item?.embedding
        if (!Array.isArray(embedding) || embedding.length !== config.dimensions) {
          throw new Error(`Embedding provider returned a vector of unexpected size (expected ${config.dimensions}).`)
        }
        return embedding.map((value) => Number(value))
      })
    } catch (error) {
      const retryable = error?.name === 'AbortError' || error instanceof TypeError
      if (retryable && attempt < 2) {
        await sleep(400 * 2 ** attempt)
        return requestEmbeddings(inputs, attempt + 1)
      }
      throw error
    } finally {
      clearTimeout(timeout)
    }
  }

  async function embedBatch(inputs) {
    if (!config.enabled) return null
    if (!Array.isArray(inputs) || !inputs.length) return []
    if (inputs.length > MAX_BATCH) throw new Error(`Embedding batch exceeds ${MAX_BATCH} inputs.`)
    return requestEmbeddings(inputs)
  }

  return {
    config,
    enabled: config.enabled,
    async embed(text) {
      const vectors = await embedBatch([String(text || '')])
      return vectors ? vectors[0] : null
    },
    embedBatch,
  }
}
