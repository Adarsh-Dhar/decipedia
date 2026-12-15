// Archive storage adapters. Every store is content-addressed by sha256 and
// supports put/get/head/verify so the archive service can confirm stored
// bytes match the recorded hash before marking a snapshot permanent.
//
// Stores:
//   - LocalArchiveStore: filesystem, for development and the optional local
//     cache/baseline copy. It is never an independent replica — it shares
//     the host's failure domain.
//   - HttpArchiveStore: authenticated object storage (S3-compatible or any
//     HTTP store that accepts PUT/GET). Every remote store declares a
//     `provider` and a `failureDomain`; production requires an authenticated
//     primary plus at least one remote replica in a distinct failure domain.
//
// A failure domain is an operator assertion about the underlying provider's
// failure isolation (e.g. 'aws-us-east-1', 'backblaze', 'hetzner-fsn1'). It
// is not proof of physical separation — the configuration must accurately
// represent the providers it names.

import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function sha256Hex(body) {
  return createHash('sha256').update(body).digest('hex')
}

export class LocalArchiveStore {
  constructor(rootDir, { name = 'local', failureDomain = 'local-host' } = {}) {
    this.rootDir = rootDir
    this.name = name
    this.kind = 'local'
    this.provider = 'local-filesystem'
    this.failureDomain = failureDomain
    this.authenticated = false
  }

  pathFor(hash) {
    return join(this.rootDir, 'snapshots', `${String(hash).toLowerCase()}.json`)
  }

  async put(hash, body) {
    const filePath = this.pathFor(hash)
    await mkdir(join(this.rootDir, 'snapshots'), { recursive: true })
    await writeFile(filePath, body, 'utf8')
    return { uri: pathToFileURL(filePath).href }
  }

  async get(hash) {
    try {
      return await readFile(this.pathFor(hash), 'utf8')
    } catch {
      return null
    }
  }

  async head(hash) {
    try {
      const info = await stat(this.pathFor(hash))
      return { exists: true, bytes: info.size }
    } catch {
      return { exists: false }
    }
  }

  async verify(hash, expectedHash = hash) {
    const body = await this.get(hash)
    if (body === null) return { ok: false, error: 'missing' }
    const actual = sha256Hex(body)
    return actual === String(expectedHash).toLowerCase()
      ? { ok: true, bytes: Buffer.byteLength(body) }
      : { ok: false, error: 'hash-mismatch' }
  }

  async getReplicaHealth() {
    return { name: this.name, kind: 'local', uri: this.rootDir }
  }
}

export class HttpArchiveStore {
  constructor({ name, baseUrl, token = null, keyPrefix = '', provider = null, failureDomain = null, providerDeclared = null, failureDomainDeclared = null, fetchImpl = fetch, timeoutMs = 30000 }) {
    if (!baseUrl) throw new Error('HttpArchiveStore requires a baseUrl.')
    this.name = name || baseUrl
    this.baseUrl = String(baseUrl).trim().replace(/\/+$/, '')
    this.token = token || null
    this.keyPrefix = keyPrefix ? `${String(keyPrefix).replace(/^\/+|\/+$/g, '')}/` : ''
    this.fetchImpl = fetchImpl
    this.timeoutMs = timeoutMs
    this.kind = 'http'
    this.provider = provider || this.baseUrl
    this.failureDomain = failureDomain || this.provider
    this.authenticated = Boolean(this.token)
    // Whether the operator explicitly declared the value (vs. it being
    // derived from the URL). Production durability requires explicit
    // declarations so a copied endpoint cannot silently satisfy the policy.
    this.providerDeclared = providerDeclared ?? Boolean(provider)
    this.failureDomainDeclared = failureDomainDeclared ?? Boolean(failureDomain)
  }

  urlFor(hash) {
    return `${this.baseUrl}/${this.keyPrefix}snapshots/${String(hash).toLowerCase()}.json`
  }

  headers(extra = {}) {
    const headers = { 'Content-Type': 'application/json', ...extra }
    if (this.token) headers.Authorization = `Bearer ${this.token}`
    return headers
  }

  async put(hash, body) {
    const response = await this.fetchImpl(this.urlFor(hash), {
      method: 'PUT',
      headers: this.headers(),
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (!response.ok) throw new Error(`archive store PUT failed: ${response.status}`)
    return { uri: this.urlFor(hash) }
  }

  async get(hash) {
    const response = await this.fetchImpl(this.urlFor(hash), {
      headers: this.headers({ Accept: 'application/json' }),
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`archive store GET failed: ${response.status}`)
    return response.text()
  }

  async head(hash) {
    const response = await this.fetchImpl(this.urlFor(hash), {
      method: 'HEAD',
      headers: this.headers(),
      signal: AbortSignal.timeout(this.timeoutMs),
    }).catch(() => null)
    if (!response) return { exists: false, error: 'unreachable' }
    return { exists: response.ok, status: response.status }
  }

  async verify(hash, expectedHash = hash) {
    try {
      const body = await this.get(hash)
      if (body === null) return { ok: false, error: 'missing' }
      return sha256Hex(body) === String(expectedHash).toLowerCase()
        ? { ok: true, bytes: Buffer.byteLength(body) }
        : { ok: false, error: 'hash-mismatch' }
    } catch (error) {
      return { ok: false, error: String(error?.message || error) }
    }
  }

  async getReplicaHealth() {
    const head = await this.head('0'.repeat(64)).catch(() => ({ exists: false }))
    return { name: this.name, kind: 'http', uri: this.baseUrl, reachable: head.exists || head.status !== undefined }
  }
}

// Build the configured store set from the environment:
//   ARCHIVE_OBJECT_STORE_URL / ARCHIVE_OBJECT_STORE_TOKEN — authenticated
//     primary object store (production contract).
//   ARCHIVE_OBJECT_STORE_PROVIDER — provider label for the primary
//     (default: the store host). ARCHIVE_OBJECT_STORE_FAILURE_DOMAIN —
//     declared failure domain (default: the provider).
//   ARCHIVE_REPLICA_STORES — JSON array of { name, url, token?, provider?,
//     failureDomain? } independent replicas. ARCHIVE_MIRROR_URL remains as a
//     comma-separated list of replica base URLs (token via
//     ARCHIVE_MIRROR_TOKEN, single shared token, or per-entry `url|token`;
//     failure domain via ARCHIVE_MIRROR_FAILURE_DOMAIN, default the host).
export function configuredStores({ rootDir, fetchImpl = fetch } = {}) {
  // The primary and the replica list are tracked separately: a replica is
  // never promoted to primary. Without ARCHIVE_OBJECT_STORE_URL the primary
  // is the local baseline store even when replicas are configured.
  const objectUrl = (process.env.ARCHIVE_OBJECT_STORE_URL || '').trim()
  const objectProvider = (process.env.ARCHIVE_OBJECT_STORE_PROVIDER || '').trim()
  const objectDomain = (process.env.ARCHIVE_OBJECT_STORE_FAILURE_DOMAIN || '').trim()
  const primary = objectUrl
    ? new HttpArchiveStore({
        name: 'object-store',
        baseUrl: objectUrl,
        token: process.env.ARCHIVE_OBJECT_STORE_TOKEN || null,
        provider: objectProvider || null,
        failureDomain: objectDomain || null,
        providerDeclared: Boolean(objectProvider),
        failureDomainDeclared: Boolean(objectDomain),
        fetchImpl,
      })
    : new LocalArchiveStore(rootDir, { name: 'local' })
  let replicas = []
  const replicaJson = (process.env.ARCHIVE_REPLICA_STORES || '').trim()
  if (replicaJson) {
    try {
      const parsed = JSON.parse(replicaJson)
      if (Array.isArray(parsed)) replicas = parsed.filter((r) => r && r.url)
    } catch {
      console.error('ARCHIVE_REPLICA_STORES is not valid JSON; ignoring.')
    }
  }
  const mirrorUrls = (process.env.ARCHIVE_MIRROR_URL || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  const sharedToken = (process.env.ARCHIVE_MIRROR_TOKEN || '').trim() || null
  const mirrorDomain = (process.env.ARCHIVE_MIRROR_FAILURE_DOMAIN || '').trim() || null
  for (const entry of mirrorUrls) {
    const [url, token] = entry.split('|').map((part) => part.trim())
    replicas.push({
      name: url,
      url,
      token: token || sharedToken || null,
      provider: undefined,
      failureDomain: mirrorDomain || undefined,
      failureDomainDeclared: Boolean(mirrorDomain),
    })
  }
  const replicaStores = replicas.map((replica) => new HttpArchiveStore({
    name: replica.name || replica.url,
    baseUrl: replica.url,
    token: replica.token || null,
    provider: replica.provider || undefined,
    failureDomain: replica.failureDomain || undefined,
    providerDeclared: Boolean(replica.provider),
    failureDomainDeclared: replica.failureDomainDeclared ?? Boolean(replica.failureDomain),
    fetchImpl,
  }))
  return { primary, replicas: replicaStores }
}
