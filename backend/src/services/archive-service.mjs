import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById, getRevisionByNumber } from '../repositories/revision-repository.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import { normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import {
  getArchiveRecordByHash,
  getArchiveRecordForRevision,
  getArchiveStats,
  insertArchiveRecord,
  listArchiveRecordsForArticle,
  listUnarchivedRevisions,
  markArchiveVerified,
} from '../repositories/archive-repository.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HASH_PATTERN = /^[0-9a-f]{64}$/i

function archiveRoot() {
  return process.env.ARCHIVE_DIR || join(process.cwd(), '.archive')
}

// Durable object storage: ARCHIVE_OBJECT_STORE_URL is the base URL of an
// S3-compatible or plain HTTP object store. Snapshots are stored at
// <base>/snapshots/<sha256>.json so they are content-addressed and publicly
// retrievable. ARCHIVE_MIRROR_URL accepts a comma-separated list of
// independent replica endpoints that receive a PUT of the same payload.
function objectStoreBase() {
  return (process.env.ARCHIVE_OBJECT_STORE_URL || '').trim().replace(/\/+$/, '')
}

function objectStoreKey(hash) {
  return `snapshots/${hash}.json`
}

function mirrorUrls() {
  return (process.env.ARCHIVE_MIRROR_URL || '')
    .split(',')
    .map((value) => value.trim().replace(/\/+$/, ''))
    .filter(Boolean)
}

function snapshotPayload(revision, articleSlug) {
  return {
    format: 'decipedia-archive-v1',
    archivedAt: new Date().toISOString(),
    articleSlug,
    revision: {
      id: revision.id ?? revision.revisionId,
      revisionNumber: revision.revisionNumber,
      title: revision.title,
      summary: revision.summary,
      topic: revision.topic || null,
      tags: revision.tags || [],
      content: revision.content,
      referenceUrls: revision.referenceUrls || [],
      revisionSummary: revision.revisionSummary || '',
      contentHash: revision.contentHash || null,
      previousContentHash: revision.previousContentHash || null,
      verificationStatus: revision.verificationStatus || 'unverified',
      createdAt: iso(revision.revisionCreatedAt || revision.createdAt),
    },
  }
}

// Public record shape: never expose internal storage paths. Consumers get a
// content hash, a public download URL and replica health instead.
function toRecord(row) {
  const hash = row.contentHash || ''
  return {
    id: row.id,
    revisionId: row.revisionId,
    revisionNumber: row.revisionNumber ?? null,
    articleSlug: row.articleSlug || null,
    contentHash: hash,
    bytes: row.bytes ?? null,
    status: row.status,
    replicas: (row.replicas || []).map((replica) => ({
      uri: replica.uri || null,
      ok: replica.ok ?? null,
      status: replica.status ?? null,
      error: replica.error || null,
    })),
    downloadUrl: HASH_PATTERN.test(hash) ? `/api/content/archive/snapshots/${hash}` : null,
    archivedAt: iso(row.archivedAt),
    lastVerifiedAt: row.lastVerifiedAt ? iso(row.lastVerifiedAt) : null,
  }
}

function localPathFromUri(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('file://')) return null
  try {
    return fileURLToPath(uri)
  } catch {
    return null
  }
}

export function createArchiveService(db, { fetchImpl = fetch } = {}) {
  // Write the immutable snapshot to the configured stores: the durable object
  // store when ARCHIVE_OBJECT_STORE_URL is set, local archive storage
  // otherwise, plus every ARCHIVE_MIRROR_URL replica.
  async function storeSnapshot(revision, articleSlug) {
    const payload = snapshotPayload(revision, articleSlug)
    const body = JSON.stringify(payload, null, 2)
    const hash = createHash('sha256').update(body).digest('hex')
    const relative = `${articleSlug}/revision-${revision.revisionNumber}-${hash.slice(0, 12)}.json`
    const filePath = join(archiveRoot(), relative)
    await mkdir(join(archiveRoot(), articleSlug), { recursive: true })
    await writeFile(filePath, body, 'utf8')

    const replicas = [{ uri: 'local', ok: true }]
    const base = objectStoreBase()
    if (base) {
      const url = `${base}/${objectStoreKey(hash)}`
      try {
        const response = await fetchImpl(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
        replicas.push({ uri: base, ok: response.ok, status: response.status })
      } catch (error) {
        replicas.push({ uri: base, ok: false, error: String(error?.message || error) })
      }
    }
    for (const mirror of mirrorUrls()) {
      try {
        const response = await fetchImpl(`${mirror}/${encodeURIComponent(articleSlug)}/${encodeURIComponent(`revision-${revision.revisionNumber}.json`)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
        replicas.push({ uri: mirror, ok: response.ok, status: response.status })
      } catch (error) {
        replicas.push({ uri: mirror, ok: false, error: String(error?.message || error) })
      }
    }
    return { archiveUri: `file://${filePath}`, contentHash: hash, bytes: Buffer.byteLength(body), replicas }
  }

  async function archiveRevisionRow(revision, articleSlug) {
    const existing = await getArchiveRecordForRevision(db, revision.id || revision.revisionId)
    if (existing?.status === 'archived') return existing
    try {
      const stored = await storeSnapshot(revision, articleSlug)
      await insertArchiveRecord(db, {
        revisionId: revision.id || revision.revisionId,
        archiveUri: stored.archiveUri,
        contentHash: stored.contentHash,
        bytes: stored.bytes,
        status: 'archived',
        replicas: stored.replicas,
      })
    } catch (error) {
      await insertArchiveRecord(db, {
        revisionId: revision.id || revision.revisionId,
        archiveUri: 'pending://unwritten',
        contentHash: revision.contentHash || 'unknown',
        status: 'failed',
        replicas: [{ error: String(error?.message || error) }],
      }).catch(() => {})
      throw error
    }
    return getArchiveRecordForRevision(db, revision.id || revision.revisionId)
  }

  // Retrieve snapshot bytes from the durable object store first, then the
  // local archive file recorded in archive_uri.
  async function readSnapshotBody(record) {
    const hash = record.contentHash
    const base = objectStoreBase()
    if (base && HASH_PATTERN.test(hash)) {
      try {
        const response = await fetchImpl(`${base}/${objectStoreKey(hash)}`)
        if (response.ok) return await response.text()
      } catch {
        // fall through to local storage
      }
    }
    const localPath = localPathFromUri(record.archiveUri)
    if (localPath) return await readFile(localPath, 'utf8')
    throw notFound('The archived snapshot is not retrievable from any configured store.')
  }

  // Hash verification on every retrieval: the stored bytes must hash to the
  // recorded content_hash or the snapshot is rejected.
  async function verifiedSnapshot(record) {
    if (record.status !== 'archived') {
      throw notFound('This revision has no archived snapshot.')
    }
    const body = await readSnapshotBody(record)
    const actual = createHash('sha256').update(body).digest('hex')
    if (actual !== record.contentHash) {
      throw conflict('Archived snapshot failed integrity verification.')
    }
    await markArchiveVerified(db, record.id).catch(() => {})
    return JSON.parse(body)
  }

  async function resolveRevisionRef(article, revisionRef) {
    const ref = String(revisionRef || '').trim()
    if (!ref) return getRevisionById(db, article.id, article.revisionId)
    if (UUID_PATTERN.test(ref)) return getRevisionById(db, article.id, ref)
    const number = Number(ref)
    if (Number.isInteger(number) && number > 0) return getRevisionByNumber(db, article.id, number)
    throw badRequest('revision must be a revision number or UUID.')
  }

  function isModerator(ownerAddress) {
    const wallet = normalizeWalletAddress(ownerAddress)
    const moderators = new Set((process.env.REVIEW_MODERATOR_ADDRESSES || '').split(',').map((v) => normalizeWalletAddress(v)).filter(Boolean))
    return moderators.has(wallet)
  }

  return {
    // Authenticated: archive the article's current or a given revision, or
    // all unarchived revisions when `all: true`. Restricted to the article
    // owner and editorial moderators.
    async archiveArticle(ownerAddress, slug, input = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const publisherWallet = await getArticlePublisherWallet(db, article.slug, article.id)
      const callerWallet = normalizeWalletAddress(ownerAddress)
      if (!isModerator(ownerAddress) && (!callerWallet || callerWallet !== normalizeWalletAddress(publisherWallet))) {
        throw forbidden('Only the article owner or a moderator can archive this article.')
      }

      if (input.all === true) {
        const pending = await listUnarchivedRevisions(db, { limit: 500 })
        const forArticle = pending.filter((row) => row.articleSlug === article.slug)
        const results = []
        for (const row of forArticle) {
          results.push(toRecord(await archiveRevisionRow(row, article.slug)))
        }
        return { articleSlug: article.slug, archived: results.length, items: results }
      }

      const revision = await resolveRevisionRef(article, input.revisionId || input.revisionNumber)
      if (!revision) throw notFound('The requested revision does not exist.')
      const record = await archiveRevisionRow(revision, article.slug)
      return { articleSlug: article.slug, record: toRecord(record) }
    },

    // Batch entry point for the archive worker: archives every revision that
    // lacks an archive record, up to `limit` per call.
    async archivePending({ limit = 100 } = {}) {
      const bounded = Math.min(Math.max(Number(limit) || 100, 1), 1000)
      const pending = await listUnarchivedRevisions(db, { limit: bounded })
      const results = []
      const failures = []
      for (const row of pending) {
        try {
          results.push(toRecord(await archiveRevisionRow(row, row.articleSlug)))
        } catch (error) {
          failures.push({ revisionId: row.revisionId, articleSlug: row.articleSlug, error: String(error?.message || error) })
        }
      }
      return { processed: results.length, failed: failures.length, items: results, failures }
    },

    async listForArticle(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const rows = await listArchiveRecordsForArticle(db, article.id)
      const current = await getArchiveRecordForRevision(db, article.revisionId)
      return {
        articleSlug: article.slug,
        currentRevisionArchived: current?.status === 'archived',
        items: rows.map(toRecord),
      }
    },

    // Public: archived snapshot for one revision of an article, verified
    // against its content hash before returning.
    async snapshot(slug, revisionRef) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')
      const revision = await resolveRevisionRef(article, revisionRef)
      if (!revision) throw notFound('The requested revision does not exist.')
      const record = await getArchiveRecordForRevision(db, revision.id)
      if (!record) throw notFound('This revision has no archived snapshot.')
      const snapshot = await verifiedSnapshot(record)
      return { articleSlug: article.slug, revisionRef: revisionRef, contentHash: record.contentHash, snapshot }
    },

    // Public: retrieve an archived snapshot directly by its content hash —
    // the stable, content-addressed download URL.
    async snapshotByHash(hash) {
      const key = String(hash || '').trim().toLowerCase()
      if (!HASH_PATTERN.test(key)) throw badRequest('hash must be a sha256 hex digest.')
      const rows = await getArchiveRecordByHash(db, key)
      const record = rows.find((row) => row.status === 'archived') || rows[0]
      if (!record) throw notFound('No archived snapshot exists for this hash.')
      const snapshot = await verifiedSnapshot(record)
      return {
        contentHash: record.contentHash,
        articleSlug: record.articleSlug || snapshot.articleSlug || null,
        revisionNumber: record.revisionNumber ?? snapshot.revision?.revisionNumber ?? null,
        archivedAt: record.archivedAt ? iso(record.archivedAt) : null,
        snapshot,
      }
    },

    async status() {
      const stats = await getArchiveStats(db)
      return {
        ...stats,
        lastArchivedAt: stats.lastArchivedAt ? iso(stats.lastArchivedAt) : null,
        storage: objectStoreBase() ? 'object-store' : 'local',
        mirrorConfigured: mirrorUrls().length > 0,
        replicas: 1 + mirrorUrls().length,
        policy: {
          retention: 'permanent',
          granularity: 'every published revision snapshot',
          integrity: 'sha256 content hash verified on every retrieval; chain hashes preserved in revision records',
        },
      }
    },
  }
}
