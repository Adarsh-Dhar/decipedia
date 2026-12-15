// Archive storage adapters. Every store is content-addressed by sha256 and
// supports put/get/head/verify so the archive service can confirm stored
// bytes match the recorded hash before marking a snapshot permanent.
//
// Stores:
//   - LocalArchiveStore: filesystem, for development and the built-in
//     primary when no object store is configured.
//   - HttpArchiveStore: authenticated object storage (S3-compatible or any
//     HTTP store that accepts PUT/GET). The bearer token is required for
//     production; unauthenticated stores are only suitable for replicas in
//     development because reads are still hash-verified.

import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function sha256Hex(body) {
  return createHash('sha256').update(body).digest('hex')
}

export class LocalArchiveStore {
  constructor(rootDir, { name = 'local' } = {}) {
    this.rootDir = rootDir
    this.name = name
    this.kind = 'local'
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
  constructor({ name, baseUrl, token = null, keyPrefix = '', fetchImpl = fetch, timeoutMs = 30000 }) {
    if (!baseUrl) throw new Error('HttpArchiveStore requires a baseUrl.')
    this.name = name || baseUrl
    this.baseUrl = String(baseUrl).trim().replace(/\/+$/, '')
    this.token = token || null
    this.keyPrefix = keyPrefix ? `${String(keyPrefix).replace(/^\/+|\/+$/g, '')}/` : ''
    this.fetchImpl = fetchImpl
    this.timeoutMs = timeoutMs
    this.kind = 'http'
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
//   ARCHIVE_REPLICA_STORES — JSON array of { name, url, token? } independent
//     replicas. ARCHIVE_MIRROR_URL remains as a comma-separated list of
//     replica base URLs (token via ARCHIVE_MIRROR_TOKEN, single shared
//     token, or per-entry `url|token`).
export function configuredStores({ rootDir, fetchImpl = fetch } = {}) {
  const stores = []
  const objectUrl = (process.env.ARCHIVE_OBJECT_STORE_URL || '').trim()
  if (objectUrl) {
    stores.push(new HttpArchiveStore({
      name: 'object-store',
      baseUrl: objectUrl,
      token: process.env.ARCHIVE_OBJECT_STORE_TOKEN || null,
      fetchImpl,
    }))
  }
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
  for (const entry of mirrorUrls) {
    const [url, token] = entry.split('|').map((part) => part.trim())
    replicas.push({ name: url, url, token: token || sharedToken || null })
  }
  for (const replica of replicas) {
    stores.push(new HttpArchiveStore({
      name: replica.name || replica.url,
      baseUrl: replica.url,
      token: replica.token || null,
      fetchImpl,
    }))
  }
  return { primary: stores[0] || new LocalArchiveStore(rootDir, { name: 'local' }), replicas: stores.slice(1) }
}
