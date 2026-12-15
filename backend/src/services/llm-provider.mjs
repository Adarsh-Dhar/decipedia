// Model-provider adapter for AI assists. Business logic lives in
// ai-service.mjs; this module only knows how to talk to an
// OpenAI-compatible chat-completions endpoint with timeouts, retries,
// token limits and JSON-mode responses.
//
// Configuration (all optional — the service falls back to deterministic
// local assists when no provider is configured):
//   LLM_BASE_URL   e.g. https://api.openai.com/v1  (required to enable)
//   LLM_API_KEY    bearer token
//   LLM_MODEL      model name (default: provider default)
//   LLM_TIMEOUT_MS request timeout (default 30000)
//   LLM_MAX_TOKENS completion cap (default 2048)
//   LLM_RETRIES    retry count on 5xx/429 (default 2)

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_TOKENS = 2048
const DEFAULT_RETRIES = 2

export function llmConfig() {
  const baseUrl = (process.env.LLM_BASE_URL || '').trim().replace(/\/+$/, '')
  if (!baseUrl) return null
  return {
    baseUrl,
    apiKey: process.env.LLM_API_KEY || null,
    model: process.env.LLM_MODEL || null,
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
    maxTokens: Number(process.env.LLM_MAX_TOKENS) || DEFAULT_MAX_TOKENS,
    retries: Math.max(0, Number(process.env.LLM_RETRIES) || DEFAULT_RETRIES),
  }
}

export function llmEnabled() {
  return llmConfig() !== null
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Ask the configured model for a JSON response. `system` frames the task;
// `user` carries the payload. Returns the parsed JSON value. Throws on
// transport errors, non-2xx responses and invalid JSON.
export async function generateJson({ system, user, maxTokens, temperature = 0.2, fetchImpl = fetch } = {}) {
  const config = llmConfig()
  if (!config) throw new Error('No LLM provider is configured (LLM_BASE_URL).')
  const body = {
    model: config.model || undefined,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature,
    max_tokens: maxTokens || config.maxTokens,
    response_format: { type: 'json_object' },
  }
  let lastError = null
  for (let attempt = 0; attempt <= config.retries; attempt += 1) {
    try {
      const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.timeoutMs),
      })
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`LLM request failed: ${response.status}`)
        if (attempt < config.retries) {
          await sleep(500 * (attempt + 1))
          continue
        }
        throw lastError
      }
      if (!response.ok) {
        throw new Error(`LLM request failed: ${response.status}`)
      }
      const payload = await response.json()
      const content = payload?.choices?.[0]?.message?.content
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('LLM returned an empty response.')
      }
      try {
        return { data: JSON.parse(content), model: payload?.model || config.model || null }
      } catch {
        // Some providers wrap JSON in prose or code fences — extract the
        // first balanced JSON object as a fallback.
        const match = content.match(/\{[\s\S]*\}/)
        if (match) return { data: JSON.parse(match[0]), model: payload?.model || config.model || null }
        throw new Error('LLM response was not valid JSON.')
      }
    } catch (error) {
      lastError = error
      if (attempt < config.retries && !String(error?.message || '').includes('LLM request failed: 4')) {
        await sleep(500 * (attempt + 1))
        continue
      }
      throw error
    }
  }
  throw lastError || new Error('LLM request failed.')
}

export function providerInfo() {
  const config = llmConfig()
  return config
    ? { enabled: true, provider: 'openai-compatible', model: config.model || 'default', baseUrl: config.baseUrl }
    : { enabled: false, provider: null, model: null }
}
