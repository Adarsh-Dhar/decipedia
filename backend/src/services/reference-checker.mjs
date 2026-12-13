import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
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

// Resolve a hostname once, reject private/loopback/link-local destinations,
// and return the validated address set. The addresses are pinned into the
// socket connect via a custom `lookup` so a DNS rebinding attack cannot
// swap the record between validation and connection (TOCTOU).
export async function resolvePublicTarget(url, { lookupImpl = lookup } = {}) {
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
    return { url: parsed, hostname, addresses: [{ address: hostname, family: isIP(hostname) }] }
  }
  let addresses
  try {
    addresses = await lookupImpl(hostname, { all: true, verbatim: true })
  } catch {
    throw new Error('The URL host could not be resolved.')
  }
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new Error('The URL host is not allowed.')
  }
  return { url: parsed, hostname, addresses }
}

// Backwards-compatible helper: resolves and validates a URL, returning the
// parsed URL. Prefer resolvePublicTarget when the pinned addresses are needed.
export async function assertPublicHost(url, options = {}) {
  return (await resolvePublicTarget(url, options)).url
}

const MAX_REDIRECTS = 5
const TIMEOUT_MS = 10_000
const MAX_BODY_BYTES = 64 * 1024

function pinnedLookup(addresses) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options
      options = {}
    }
    if (options?.all) return callback(null, addresses)
    const first = addresses[0]
    return callback(null, first.address, first.family)
  }
}

// Performs a single HTTP request against an already-validated target. The
// socket always connects to the pre-validated addresses; TLS SNI and the
// Host header still use the original hostname.
export function requestOnce(target, method, { maxBodyBytes = MAX_BODY_BYTES } = {}) {
  const { url: parsed, hostname, addresses } = target
  const transport = parsed.protocol === 'https:' ? httpsRequest : httpRequest
  const headers = {
    'user-agent': 'DecipediaReferenceChecker/1.0',
    accept: '*/*',
    host: parsed.host,
  }
  if (method === 'GET') headers.range = 'bytes=0-1023'

  return new Promise((resolve, reject) => {
    const req = transport({
      protocol: parsed.protocol,
      hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers,
      lookup: pinnedLookup(addresses),
      servername: parsed.protocol === 'https:' ? hostname : undefined,
    }, (res) => {
      let received = 0
      res.on('data', (chunk) => {
        received += chunk.length
        if (received > maxBodyBytes) {
          res.destroy()
        }
      })
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers }))
      res.on('error', reject)
      res.on('close', () => resolve({ status: res.statusCode || 0, headers: res.headers }))
    })
    req.setTimeout(TIMEOUT_MS, () => req.destroy(Object.assign(new Error('The request timed out.'), { name: 'TimeoutError' })))
    req.on('error', reject)
    req.end()
  })
}

function headerValue(headers, name) {
  const value = headers?.[name]
  return Array.isArray(value) ? value[0] : value
}

// Check one URL, following redirects manually and re-validating (and
// re-pinning DNS for) every hop. HEAD is tried first; servers that reject it
// (405/501) are retried with GET, and a redirect returned by that GET is
// followed like any other redirect. Returns
// { status, httpStatus, finalUrl, errorCode }.
export async function checkUrl(rawUrl, { requestImpl = requestOnce, lookupImpl = lookup } = {}) {
  const startUrl = rawUrl
  let current = rawUrl
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const target = await resolvePublicTarget(current, { lookupImpl })
      let response = await requestImpl(target, 'HEAD')
      if (response.status === 405 || response.status === 501) {
        // Some servers reject HEAD; retry the same URL with GET. The GET
        // response goes through the same redirect/classify path as HEAD.
        response = await requestImpl(target, 'GET')
      }

      if (response.status >= 300 && response.status < 400) {
        const location = headerValue(response.headers, 'location')
        if (!location) {
          return { status: 'broken', httpStatus: response.status, finalUrl: null, errorCode: 'redirect_without_location' }
        }
        current = new URL(location, target.url).href
        continue
      }
      return classify(response.status, startUrl, target.url.href)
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
