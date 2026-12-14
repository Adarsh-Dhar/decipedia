import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal'])

function ipv4Number(address) {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null
  return parts.reduce((value, part) => (value * 256) + part, 0) >>> 0
}

function inIpv4Cidr(value, network, prefix) {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  return (value & mask) === (network & mask)
}

function isPrivateIpv4(address) {
  const value = ipv4Number(address)
  if (value === null) return true
  // Deny non-global, special-purpose, documentation, benchmarking,
  // multicast and reserved ranges. Keep the list conservative for SSRF.
  const denied = [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
    ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
    ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ]
  return denied.some(([network, prefix]) => inIpv4Cidr(value, ipv4Number(network), prefix))
}

// Parses an IPv6 address (including '::' compression and an optional
// dotted-quad IPv4 tail) into its eight 16-bit groups, or null when the
// input is not a valid IPv6 address.
function parseIpv6Groups(address) {
  let input = address.toLowerCase()
  const zoneIndex = input.indexOf('%')
  if (zoneIndex !== -1) input = input.slice(0, zoneIndex)

  // An IPv4 tail (e.g. ::ffff:192.0.2.1) occupies the last two groups.
  const lastColon = input.lastIndexOf(':')
  const tail = lastColon === -1 ? input : input.slice(lastColon + 1)
  if (tail.includes('.')) {
    const parts = tail.split('.')
    if (parts.length !== 4) return null
    const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN))
    if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null
    const high = ((octets[0] << 8) | octets[1]).toString(16)
    const low = ((octets[2] << 8) | octets[3]).toString(16)
    input = `${input.slice(0, lastColon + 1)}${high}:${low}`
  }

  const separator = input.indexOf('::')
  const toGroups = (section) => {
    if (section === '') return []
    const groups = []
    for (const part of section.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null
      groups.push(parseInt(part, 16))
    }
    return groups
  }

  if (separator === -1) {
    const groups = toGroups(input)
    return groups && groups.length === 8 ? groups : null
  }
  if (input.indexOf('::', separator + 2) !== -1) return null
  const head = toGroups(input.slice(0, separator))
  const rest = toGroups(input.slice(separator + 2))
  if (!head || !rest) return null
  const missing = 8 - head.length - rest.length
  if (missing < 1) return null
  return [...head, ...Array(missing).fill(0), ...rest]
}

function ipv6Bytes(groups) {
  const bytes = new Uint8Array(16)
  groups.forEach((group, index) => {
    bytes[index * 2] = group >> 8
    bytes[index * 2 + 1] = group & 0xff
  })
  return bytes
}

function isZeroRange(bytes, from, to) {
  for (let index = from; index < to; index += 1) {
    if (bytes[index] !== 0) return false
  }
  return true
}

function embeddedIpv4(bytes, offset) {
  return `${bytes[offset]}.${bytes[offset + 1]}.${bytes[offset + 2]}.${bytes[offset + 3]}`
}

function isPrivateIpv6(address) {
  const groups = parseIpv6Groups(address)
  if (!groups) return true
  const bytes = ipv6Bytes(groups)

  // Unspecified (::) and loopback (::1).
  if (isZeroRange(bytes, 0, 16)) return true
  if (isZeroRange(bytes, 0, 15) && bytes[15] === 1) return true

  // IPv4-mapped ::ffff:a.b.c.d — including the hexadecimal group form
  // (::ffff:7f00:1) because the parser normalizes both to the same bytes.
  if (isZeroRange(bytes, 0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isPrivateIpv4(embeddedIpv4(bytes, 12))
  }
  // IPv4-translated ::ffff:0:a.b.c.d.
  if (isZeroRange(bytes, 0, 8) && bytes[8] === 0xff && bytes[9] === 0xff && bytes[10] === 0 && bytes[11] === 0) {
    return isPrivateIpv4(embeddedIpv4(bytes, 12))
  }
  // Deprecated IPv4-compatible ::a.b.c.d (:: and ::1 handled above).
  if (isZeroRange(bytes, 0, 12)) return isPrivateIpv4(embeddedIpv4(bytes, 12))
  // NAT64 well-known prefix 64:ff9b::/96 embeds the IPv4 in the last 32 bits.
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && isZeroRange(bytes, 4, 12)) {
    return isPrivateIpv4(embeddedIpv4(bytes, 12))
  }
  // NAT64 local-use prefix 64:ff9b:1::/48 is not globally routable.
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b
    && bytes[4] === 0x00 && bytes[5] === 0x01) {
    return true
  }
  // 6to4 2002::/16 embeds the relay IPv4 in bytes 2-5.
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return isPrivateIpv4(embeddedIpv4(bytes, 2))
  // Teredo 2001:0000::/32 obfuscates the client IPv4 (bitwise NOT) in the
  // last 32 bits.
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) {
    return isPrivateIpv4([bytes[12] ^ 0xff, bytes[13] ^ 0xff, bytes[14] ^ 0xff, bytes[15] ^ 0xff].join('.'))
  }
  // Only accept IPv6 global-unicast space (2000::/3). This rejects
  // unspecified/special-purpose blocks such as 100::/64, discard-only
  // 100::/64, benchmarking 2001:2::/48, and other non-global allocations.
  // Explicitly reject transition/documentation allocations within 2000::/3.
  const globalUnicast = (bytes[0] & 0xe0) === 0x20
  if (!globalUnicast) return true
  // 2001::/23 is reserved for IETF protocol assignments; conservatively
  // deny the entire block, including benchmarking and special-purpose uses.
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] <= 0x01) return true
  // 6to4 and documentation prefixes are not accepted as fetch destinations.
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return true
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true

  // Link-local fe80::/10.
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true
  // Unique-local fc00::/7.
  if ((bytes[0] & 0xfe) === 0xfc) return true
  // Multicast ff00::/8.
  if (bytes[0] === 0xff) return true
  // Documentation prefix 2001:db8::/32 is never a routable destination.
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true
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
    const chunks = []
    let received = 0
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
      res.on('data', (chunk) => {
        received += chunk.length
        if (received <= maxBodyBytes) chunks.push(chunk)
        if (received > maxBodyBytes) {
          res.destroy()
        }
      })
      const done = () => resolve({
        status: res.statusCode || 0,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      })
      res.on('end', done)
      res.on('error', reject)
      res.on('close', done)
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
  const startUrl = referenceResolverUrl(rawUrl)
  let current = startUrl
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
          return { status: 'broken', httpStatus: response.status, finalUrl: null, errorCode: 'redirect_without_location', details: {} }
        }
        current = new URL(location, target.url).href
        continue
      }
      return classify(response, startUrl, target.url.href)
    }
    return { status: 'broken', httpStatus: null, finalUrl: null, errorCode: 'too_many_redirects', details: {} }
  } catch (error) {
    const code = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout'
      : /not allowed|could not be resolved|Only http/.test(error?.message || '') ? 'blocked'
      : 'network_error'
    return { status: code === 'blocked' ? 'blocked' : 'broken', httpStatus: null, finalUrl: null, errorCode: code, details: {} }
  }
}

// Content-level checks run only when a response body was actually fetched
// (the GET fallback after a rejected HEAD). HEAD-only successes cannot be
// sniffed, so they stay 'reachable'/'redirected'.
const SOFT_404_PATTERNS = [
  /<title[^>]*>[^<]*\b(404|page not found|not found)\b/i,
  /\b(page|article|post|document)\s+(could not|cannot|can not)\s+be found\b/i,
  /\bthe page you (are|were) looking for\b[^.]{0,80}\b(not found|does not exist|unavailable)\b/i,
]
const PAYWALL_PATTERNS = [
  /\b(subscribe|subscription)\s+to\s+(continue|read|view|access|unlock)\b/i,
  /\b(this|the)\s+(article|story|content|page)\s+is\s+(for\s+subscribers|behind\s+(a\s+)?paywall|premium)\b/i,
  /\byou'?ve\s+(reached|hit)\s+your\s+(free\s+)?(article\s+)?limit\b/i,
]

function sniffBody(body) {
  if (!body) return { soft404: false, paywall: false }
  const head = body.slice(0, 16 * 1024)
  return {
    soft404: SOFT_404_PATTERNS.some((pattern) => pattern.test(head)),
    paywall: PAYWALL_PATTERNS.some((pattern) => pattern.test(head)),
  }
}

function responseDetails(response) {
  const etag = headerValue(response.headers, 'etag')
  const lastModified = headerValue(response.headers, 'last-modified')
  const sniffed = sniffBody(response.body)
  return {
    ...(etag ? { etag: String(etag).slice(0, 300) } : {}),
    ...(lastModified ? { lastModified: String(lastModified).slice(0, 100) } : {}),
    ...(sniffed.soft404 ? { soft404: true } : {}),
    ...(sniffed.paywall ? { paywall: true } : {}),
  }
}

function classify(response, startUrl, finalUrl) {
  const redirected = finalUrl !== startUrl
  const details = responseDetails(response)
  if (response.status >= 200 && response.status < 300) {
    if (details.soft404) {
      return { status: 'soft_404', httpStatus: response.status, finalUrl: null, errorCode: 'soft_404', details }
    }
    if (details.paywall) {
      return { status: 'paywall', httpStatus: response.status, finalUrl: null, errorCode: 'paywall', details }
    }
    return { status: redirected ? 'redirected' : 'reachable', httpStatus: response.status, finalUrl: redirected ? finalUrl : null, errorCode: null, details }
  }
  // Auth/rate failures get their own buckets instead of one ambiguous
  // "blocked" status.
  if (response.status === 401) {
    return { status: 'unauthorized', httpStatus: response.status, finalUrl: null, errorCode: 'http_401', details }
  }
  if (response.status === 403) {
    return { status: 'forbidden', httpStatus: response.status, finalUrl: null, errorCode: 'http_403', details }
  }
  if (response.status === 429) {
    return { status: 'rate_limited', httpStatus: response.status, finalUrl: null, errorCode: 'http_429', details }
  }
  return { status: 'broken', httpStatus: response.status, finalUrl: null, errorCode: `http_${response.status}`, details }
}

// --- Reference identifiers -------------------------------------------------
//
// References are stored as plain strings (often URLs). DOI and ISBN
// identifiers are extracted so the checker can resolve canonical metadata
// and deduplicate the same work cited through different links.

const ISBN_CLEAN = /[^0-9Xx]/g

// Normalizes an ISBN-10/13 to its canonical hyphenless form (uppercase X).
// Returns null when the check digit is invalid.
export function normalizeIsbn(raw) {
  const cleaned = String(raw || '').replace(ISBN_CLEAN, '').toUpperCase()
  if (cleaned.length === 10) {
    let sum = 0
    for (let i = 0; i < 9; i += 1) sum += (10 - i) * (cleaned.charCodeAt(i) - 48)
    const check = (11 - (sum % 11)) % 11
    const expected = cleaned[9] === 'X' ? 10 : cleaned.charCodeAt(9) - 48
    if (check !== expected) return null
    return cleaned
  }
  if (cleaned.length === 13) {
    let sum = 0
    for (let i = 0; i < 12; i += 1) sum += (i % 2 === 0 ? 1 : 3) * (cleaned.charCodeAt(i) - 48)
    if ((10 - (sum % 10)) % 10 !== cleaned.charCodeAt(12) - 48) return null
    return cleaned
  }
  return null
}

// Extracts a scholarly identifier from a reference string. Handles `doi:`,
// doi.org/dx.doi.org URLs, bare "doi:10.x" text and explicit `isbn:` /
// isbn.org forms. Returns { type: 'doi'|'isbn', value } or null.
export function extractReferenceIdentifier(reference) {
  const text = String(reference || '').trim()
  if (!text) return null

  const doiMatch = text.match(/^doi:\s*(10\.\d{4,9}\/\S+)$/i)
    || text.match(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\/(10\.\d{4,9}\/\S+)$/i)
    || text.match(/^(10\.\d{4,9}\/\S+)$/)
  if (doiMatch) {
    const value = decodeURIComponent(doiMatch[1]).replace(/[.,;)\]]+$/, '')
    return { type: 'doi', value: value.toLowerCase() }
  }

  const isbnMatch = text.match(/^isbn:\s*(\S+)$/i)
    || text.match(/^(?:https?:\/\/)?(?:www\.)?isbn\.org\/(?:isbn\/)?(\S+)$/i)
  if (isbnMatch) {
    const value = normalizeIsbn(isbnMatch[1])
    if (value) return { type: 'isbn', value }
  }
  return null
}

// A reference is publishable when it is an http(s) URL or a scholarly
// identifier (DOI/ISBN) that extractReferenceIdentifier can resolve.
export function isSupportedReference(reference) {
  const text = String(reference || '').trim()
  if (!text) return false
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text)
      return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
      return false
    }
  }
  return extractReferenceIdentifier(text) !== null
}

// Canonical http(s) URL used to probe a reference. Identifier references
// that are not already URLs resolve through their public resolver — DOIs via
// doi.org, ISBNs via the Open Library record the metadata lookup uses — so
// the same reachability pipeline applies to every reference form.
export function referenceResolverUrl(reference) {
  const text = String(reference || '').trim()
  if (/^https?:\/\//i.test(text)) return text
  const identifier = extractReferenceIdentifier(text)
  if (!identifier) return text
  if (identifier.type === 'doi') return `https://doi.org/${identifier.value}`
  if (identifier.type === 'isbn') return `https://openlibrary.org/isbn/${identifier.value}.json`
  return text
}

// Canonical dedupe key for a reference: scholarly identifiers collapse to
// `id:type:value` so the same DOI cited via doi.org, dx.doi.org and `doi:`
// forms counts once; plain URLs normalize scheme/host case, drop the
// fragment and common tracking parameters, and remove a trailing slash.
export function normalizeReferenceKey(reference) {
  const identifier = extractReferenceIdentifier(reference)
  if (identifier) return `id:${identifier.type}:${identifier.value}`
  const text = String(reference || '').trim()
  try {
    const url = new URL(text)
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      url.protocol = url.protocol.toLowerCase()
      url.hostname = url.hostname.toLowerCase()
      url.hash = ''
      for (const key of [...url.searchParams.keys()]) {
        if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|ref_src$)/i.test(key)) url.searchParams.delete(key)
      }
      url.pathname = url.pathname.replace(/\/+$/, '') || '/'
      return url.href
    }
  } catch {
    // Not a URL — fall through to trimmed text.
  }
  return text.toLowerCase().replace(/\s+/g, ' ')
}
