import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getRevisionById, getRevisionByNumber } from '../repositories/revision-repository.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import { normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import {
  claimArchiveJob,
  completeArchiveJob,
  failArchiveJob,
  getArchiveRecordByHash,
  getArchiveRecordForRevision,
  getArchiveStats,
  listArchiveRecordsForArticle,
  listArchiveWork,
  markArchiveVerified,
  updateArchiveReplicas,
} from '../repositories/archive-repository.mjs'
import { configuredStores, LocalArchiveStore, sha256Hex } from '../storage/archive-store.mjs'
import { badRequest, conflict, forbidden, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HASH_PATTERN = /^[0-9a-f]{64}$/i

function archiveRoot() {
  return process.env.ARCHIVE_DIR || join(process.cwd(), '.archive')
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
    retryCount: row.retryCount ?? 0,
    nextRetryAt: row.nextRetryAt ? iso(row.nextRetryAt) : null,
    replicas: (row.replicas || []).map((replica) => ({
      name: replica.name || replica.uri || null,
      // Local filesystem URIs (file://…) are internal storage details and
      // are never exposed in public archive responses.
      uri: replica.uri && !String(replica.uri).startsWith('file://') ? replica.uri : null,
      kind: replica.kind || null,
      provider: replica.provider || null,
      failureDomain: replica.failureDomain || null,
      authenticated: replica.authenticated ?? null,
      independent: replica.independent ?? null,
      ok: replica.ok ?? null,
      verified: replica.verified ?? null,
      status: replica.status ?? null,
      error: replica.error || null,
    })),
    downloadUrl: HASH_PATTERN.test(hash) ? `/api/content/archive/snapshots/${hash}` : null,
    archivedAt: iso(row.archivedAt),
    lastVerifiedAt: row.lastVerifiedAt ? iso(row.lastVerifiedAt) : null,
  }
}

export function createArchiveService(db, { fetchImpl = fetch } = {}) {
  // Configured stores: authenticated primary object store when
  // ARCHIVE_OBJECT_STORE_URL is set, otherwise the local filesystem store;
  // plus every configured independent replica.
  const { primary, replicas } = configuredStores({ rootDir: archiveRoot(), fetchImpl })
  const localStore = primary instanceof LocalArchiveStore
    ? primary
    : new LocalArchiveStore(archiveRoot(), { name: 'local' })
  // Write targets: primary, the local baseline copy (when it is not the
  // primary), and every configured replica.
  const writeTargets = [primary]
  if (localStore !== primary) writeTargets.push(localStore)
  for (const replica of replicas) writeTargets.push(replica)
  // Read order for failover: primary first, then local baseline, then each
  // replica in configuration order.
  const readTargets = [primary]
  if (localStore !== primary) readTargets.push(localStore)
  for (const replica of replicas) {
    if (!readTargets.includes(replica)) readTargets.push(replica)
  }

  const production = process.env.NODE_ENV === 'production'
  // ARCHIVE_REQUIRE_REPLICA=1 demands the strict policy outside production;
  // production always uses it. The strict policy requires the primary plus
  // at least one verified remote replica whose declared failure domain is
  // distinct from the primary's. The local filesystem baseline is a
  // failover copy, never an independent replica — it shares the host's
  // failure domain.
  const strictReplicaPolicy = production || process.env.ARCHIVE_REQUIRE_REPLICA === '1'

  function isRemoteStore(store) {
    return Boolean(store) && store.kind !== 'local'
  }

  // Endpoint-level independence: two stores pointing at the same normalized
  // URL are the same storage destination. A replica that shares the
  // primary's — or another replica's — endpoint is not an independent
  // backup no matter what failure domain it declares.
  function normalizedEndpoint(store) {
    const raw = store?.baseUrl || store?.rootDir || ''
    try {
      const url = new URL(raw)
      url.hash = ''
      url.search = ''
      return `${url.protocol}//${url.host}${url.pathname}`.replace(/\/+$/, '')
    } catch {
      return String(raw).trim().replace(/\/+$/, '')
    }
  }
  const endpointStore = new Map()
  for (const store of [primary, ...replicas]) {
    const key = normalizedEndpoint(store)
    if (key && !endpointStore.has(key)) endpointStore.set(key, store)
  }
  function sharesEndpoint(store) {
    const key = normalizedEndpoint(store)
    return Boolean(key) && endpointStore.has(key) && endpointStore.get(key) !== store
  }

  // A replica counts toward durability only when it is remote, ends at a
  // different storage endpoint than the primary and every other replica,
  // declares a failure domain different from the primary's, and — in
  // production — is authenticated.
  function storeIndependent(store) {
    return isRemoteStore(store)
      && !sharesEndpoint(store)
      && Boolean(store.failureDomain)
      && store.failureDomain !== primary.failureDomain
  }

  // Configuration problems that make permanent archival impossible. In
  // production these are hard requirements; elsewhere they are advisory.
  function configProblems() {
    const problems = []
    if (production) {
      if (!isRemoteStore(primary)) {
        problems.push('production archival requires a remote primary object store (ARCHIVE_OBJECT_STORE_URL); local storage cannot be the permanent archive')
      } else {
        if (!primary.authenticated) {
          problems.push('the primary object store requires authentication (ARCHIVE_OBJECT_STORE_TOKEN)')
        }
        // Provider and failure domain must be explicitly declared — values
        // derived from the store URL do not prove the store's failure
        // isolation and cannot satisfy the durability policy.
        if (primary.providerDeclared === false) {
          problems.push('the primary object store must declare its provider (ARCHIVE_OBJECT_STORE_PROVIDER)')
        }
        if (primary.failureDomainDeclared === false) {
          problems.push('the primary object store must declare its failure domain (ARCHIVE_OBJECT_STORE_FAILURE_DOMAIN)')
        }
      }
      const remoteReplicas = replicas.filter(isRemoteStore)
      if (remoteReplicas.length === 0) {
        problems.push('production archival requires at least one remote replica (ARCHIVE_REPLICA_STORES or ARCHIVE_MIRROR_URL)')
      } else {
        for (const replica of remoteReplicas) {
          if (!replica.authenticated) {
            problems.push(`replica '${replica.name}' requires authentication`)
          }
          if (replica.providerDeclared === false) {
            problems.push(`replica '${replica.name}' must declare its provider`)
          }
          if (replica.failureDomainDeclared === false) {
            problems.push(`replica '${replica.name}' must declare a failureDomain`)
          }
          if (!storeIndependent(replica)) {
            problems.push(`replica '${replica.name}' must declare a failureDomain distinct from the primary's`)
          }
          if (sharesEndpoint(replica)) {
            problems.push(`replica '${replica.name}' shares a storage endpoint with the primary or another replica and is not an independent backup`)
          }
        }
      }
    }
    return problems
  }
  const problems = configProblems()

  function replicaPolicySatisfied(results) {
    if (!strictReplicaPolicy) {
      return results[0]?.verified === true
    }
    // `independent` is only set for remote stores whose declared failure
    // domain differs from the primary's — see storeSnapshot.
    return results[0]?.verified === true
      && results.slice(1).some((r) => r.verified === true && r.independent === true)
  }

  // Write the immutable snapshot to every configured store and verify the
  // stored bytes against the content hash. `permanent` is only reported when
  // the replica policy succeeds — a 200 from an upload is not proof.
  async function storeSnapshot(revision, articleSlug) {
    if (problems.length) {
      throw new Error(`Archive storage is not durable: ${problems.join('; ')}.`)
    }
    const payload = snapshotPayload(revision, articleSlug)
    const body = JSON.stringify(payload, null, 2)
    const hash = sha256Hex(body)
    const results = []
    for (const store of writeTargets) {
      const independent = store !== primary && storeIndependent(store)
      const entry = {
        name: store.name,
        kind: store.kind || 'remote',
        provider: store.provider || null,
        failureDomain: store.failureDomain || null,
        authenticated: store.authenticated ?? null,
        // Independence comes from declared failure-domain metadata, never
        // from the transport alone — an HTTP endpoint on the same provider
        // or failure domain is not an independent replica.
        independent,
        uri: null,
        ok: false,
        verified: false,
      }
      try {
        const stored = await store.put(hash, body)
        entry.uri = store.kind === 'local' ? null : (stored.uri || null)
        const check = await store.verify(hash, hash)
        entry.ok = true
        entry.verified = check.ok === true
        if (!entry.verified) entry.error = check.error || 'hash-mismatch'
      } catch (error) {
        entry.error = String(error?.message || error)
      }
      results.push(entry)
    }
    return {
      contentHash: hash,
      bytes: Buffer.byteLength(body),
      archiveUri: results[0]?.uri || `hash://${hash}`,
      replicas: results,
      permanent: replicaPolicySatisfied(results),
    }
  }

  async function archiveRevisionRow(revision, articleSlug, { claimOwner = 'inline' } = {}) {
    const revisionId = revision.id || revision.revisionId
    const existing = await getArchiveRecordForRevision(db, revisionId)
    if (existing?.status === 'archived') return existing

    const job = await claimArchiveJob(db, {
      revisionId,
      archiveUri: 'pending://claimed',
      contentHash: revision.contentHash || 'pending',
      claimOwner,
    })
    if (!job) {
      // Already archived by a concurrent worker, or not yet due for retry.
      return getArchiveRecordForRevision(db, revisionId)
    }

    try {
      const stored = await storeSnapshot(revision, articleSlug)
      if (!stored.permanent) {
        throw new Error('Archive replica policy not satisfied: stored bytes failed verification.')
      }
      await completeArchiveJob(db, job.id, {
        archiveUri: stored.archiveUri,
        contentHash: stored.contentHash,
        bytes: stored.bytes,
        replicas: stored.replicas,
      })
    } catch (error) {
      await failArchiveJob(db, job.id, { error: String(error?.message || error) }).catch(() => {})
      throw error
    }
    return getArchiveRecordForRevision(db, revisionId)
  }

  // Retrieve snapshot bytes with failover: try each configured store in
  // order, hash-verifying every candidate before returning it. A mismatched
  // or unreachable copy is never served.
  async function readSnapshotBody(record) {
    const hash = record.contentHash
    const failures = []
    for (const store of readTargets) {
      try {
        const body = await store.get(hash)
        if (body === null) {
          failures.push({ name: store.name, error: 'missing' })
          continue
        }
        if (sha256Hex(body) !== String(hash).toLowerCase()) {
          failures.push({ name: store.name, error: 'hash-mismatch' })
          continue
        }
        // Best-effort replica health update on successful reads.
        const replicas = (record.replicas || []).map((replica) => ({ ...replica }))
        const entry = replicas.find((r) => r.name === store.name || r.uri === store.baseUrl)
        if (entry) {
          entry.ok = true
          entry.verified = true
          entry.lastReadAt = new Date().toISOString()
          await updateArchiveReplicas(db, record.id, replicas).catch(() => {})
        }
        return body
      } catch (error) {
        failures.push({ name: store.name, error: String(error?.message || error) })
      }
    }
    throw notFound(`The archived snapshot is not retrievable from any configured store (${failures.map((f) => f.name).join(', ') || 'none'}).`)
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

  // Storage configuration diagnostics: distinguishes the local baseline
  // copy, remote replicas and verified-independent durability targets.
  function storageConfig() {
    const describe = (store) => ({
      name: store.name,
      kind: store.kind || 'remote',
      provider: store.provider || null,
      providerDeclared: store.providerDeclared ?? null,
      failureDomain: store.failureDomain || null,
      failureDomainDeclared: store.failureDomainDeclared ?? null,
      authenticated: store.authenticated ?? null,
      independent: store !== primary && storeIndependent(store),
    })
    return {
      production,
      durable: problems.length === 0,
      problems,
      strictReplicaPolicy,
      primary: describe(primary),
      localBaseline: localStore !== primary ? describe(localStore) : null,
      replicas: replicas.map(describe),
    }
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
        const pending = await listArchiveWork(db, { limit: 500 })
        const forArticle = pending.filter((row) => row.articleSlug === article.slug)
        const results = []
        const failures = []
        for (const row of forArticle) {
          try {
            results.push(toRecord(await archiveRevisionRow(row, article.slug)))
          } catch (error) {
            failures.push({ revisionId: row.revisionId, error: String(error?.message || error) })
          }
        }
        return { articleSlug: article.slug, archived: results.length, failed: failures.length, items: results, failures }
      }

      const revision = await resolveRevisionRef(article, input.revisionId || input.revisionNumber)
      if (!revision) throw notFound('The requested revision does not exist.')
      const record = await archiveRevisionRow(revision, article.slug)
      return { articleSlug: article.slug, record: record ? toRecord(record) : null }
    },

    // Batch entry point for the archive worker: claims and archives every
    // revision that needs work — missing records, pending records, and
    // failed records whose retry time has arrived.
    async archivePending({ limit = 100, claimOwner = `worker-${process.pid}` } = {}) {
      const bounded = Math.min(Math.max(Number(limit) || 100, 1), 1000)
      const pending = await listArchiveWork(db, { limit: bounded })
      const results = []
      const failures = []
      for (const row of pending) {
        try {
          const record = await archiveRevisionRow(row, row.articleSlug, { claimOwner })
          if (record) results.push(toRecord(record))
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

    storageConfig,

    async status() {
      const stats = await getArchiveStats(db)
      const config = storageConfig()
      return {
        ...stats,
        lastArchivedAt: stats.lastArchivedAt ? iso(stats.lastArchivedAt) : null,
        storage: primary instanceof LocalArchiveStore ? 'local' : 'object-store',
        durable: config.durable,
        problems,
        storageConfig: config,
        // Independent remote replicas only — the local baseline copy is a
        // failover convenience, not a durability replica.
        replicas: replicas.length,
        localBaseline: localStore !== primary,
        replicaPolicy: strictReplicaPolicy ? 'primary+independent-replica' : 'primary-verified',
        policy: {
          retention: 'permanent',
          granularity: 'every published revision snapshot',
          integrity: 'sha256 content hash verified on write and on every retrieval; failed jobs retry with exponential backoff',
        },
      }
    },
  }
}
