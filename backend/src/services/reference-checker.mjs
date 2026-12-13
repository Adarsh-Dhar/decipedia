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
