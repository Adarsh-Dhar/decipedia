import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal'])

function isPrivateIpv4(address) {
  const parts = address.split('.').map((part) => Number(part))
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true
  const [a, b] = parts
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
    || a >= 224
}

function isPrivateIpv6(address) {
  const normalized = address.toLowerCase()
  if (normalized === '::1' || normalized === '::') return true
  if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true
  // IPv4-mapped IPv6 (::ffff:a.b.c.d)
  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return isPrivateIpv4(mapped[1])
  return false
}

function isPrivateAddress(address) {
  const family = isIP(address)
  if (family === 4) return isPrivateIpv4(address)
  if (family === 6) return isPrivateIpv6(address)
  return true
}

// Resolve a hostname and reject private/loopback/link-local destinations so
// the checker cannot be used for SSRF against internal infrastructure.
export async function assertPublicHost(url) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs can be checked.')
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost') || hostname.endsWith('.internal')) {
    throw new Error('The URL host is not allowed.')
  }
  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw new Error('The URL host is not allowed.')
    return parsed
  }
  let addresses
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true })
  } catch {
    throw new Error('The URL host could not be resolved.')
  }
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error('The URL host is not allowed.')
  }
  return parsed
}

const MAX_REDIRECTS = 5
const TIMEOUT_MS = 10_000
const MAX_BODY_BYTES = 64 * 1024

async function readLimited(response, maxBytes) {
  if (!response.body) return
  const reader = response.body.getReader()
  let received = 0
  try {
    for (;;) {
      const { done } = await reader.read()
      if (done) break
      received += 1
      if (received > maxBytes) {
        await reader.cancel()
        break
      }
    }
  } finally {
    reader.releaseLock?.()
  }
}

// Check one URL, following redirects manually and re-validating every hop.
// Returns { status, httpStatus, finalUrl, errorCode }.
export async function checkUrl(rawUrl, { fetchImpl = fetch } = {}) {
  const startUrl = rawUrl
  let current = rawUrl
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const parsed = await assertPublicHost(current)
      const response = await fetchImpl(parsed.href, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'user-agent': 'DecipediaReferenceChecker/1.0', accept: '*/*' },
      })
      await readLimited(response, MAX_BODY_BYTES)

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (!location) {
          return { status: 'broken', httpStatus: response.status, finalUrl: null, errorCode: 'redirect_without_location' }
        }
        current = new URL(location, parsed).href
        continue
      }
      if (response.status === 405 || response.status === 501) {
        // Some servers reject HEAD; retry once with GET.
        const getResponse = await fetchImpl(parsed.href, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { 'user-agent': 'DecipediaReferenceChecker/1.0', accept: '*/*', range: 'bytes=0-1023' },
        })
        await readLimited(getResponse, MAX_BODY_BYTES)
        return classify(getResponse.status, startUrl, parsed.href)
      }
      return classify(response.status, startUrl, parsed.href)
    }
    return { status: 'broken', httpStatus: null, finalUrl: null, errorCode: 'too_many_redirects' }
  } catch (error) {
    const code = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout'
      : /not allowed|could not be resolved|Only http/.test(error?.message || '') ? 'blocked'
      : 'network_error'
    return { status: code === 'blocked' ? 'blocked' : 'broken', httpStatus: null, finalUrl: null, errorCode: code }
  }
}

function classify(status, startUrl, finalUrl) {
  const redirected = finalUrl !== startUrl
  if (status >= 200 && status < 300) {
    return { status: redirected ? 'redirected' : 'reachable', httpStatus: status, finalUrl: redirected ? finalUrl : null, errorCode: null }
  }
  if (status === 401 || status === 403 || status === 429) {
    return { status: 'blocked', httpStatus: status, finalUrl: null, errorCode: `http_${status}` }
  }
  return { status: 'broken', httpStatus: status, finalUrl: null, errorCode: `http_${status}` }
}
