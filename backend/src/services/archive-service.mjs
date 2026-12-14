import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getArticleBySlug, getArticleRowById } from '../repositories/article-repository.mjs'
import { getRevisionById, getRevisionByNumber } from '../repositories/revision-repository.mjs'
import {
  getArchiveRecordForRevision,
  getArchiveStats,
  insertArchiveRecord,
  listArchiveRecordsForArticle,
  listUnarchivedRevisions,
} from '../repositories/archive-repository.mjs'
import { badRequest, notFound } from '../http.mjs'
import { iso } from '../http.mjs'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

function toRecord(row) {
  return {
    id: row.id,
    revisionId: row.revisionId,
    revisionNumber: row.revisionNumber ?? null,
    archiveUri: row.archiveUri,
    contentHash: row.contentHash,
    bytes: row.bytes ?? null,
    status: row.status,
    replicas: row.replicas || [],
    archivedAt: iso(row.archivedAt),
  }
}

export function createArchiveService(db, { fetchImpl = fetch } = {}) {
  // Write the immutable snapshot to local archive storage, then mirror to any
  // configured ARCHIVE_MIRROR_URL endpoints (HTTP PUT of the same payload).
  async function storeSnapshot(revision, articleSlug) {
    const payload = snapshotPayload(revision, articleSlug)
    const body = JSON.stringify(payload, null, 2)
    const hash = createHash('sha256').update(body).digest('hex')
    const relative = `${articleSlug}/revision-${revision.revisionNumber}-${hash.slice(0, 12)}.json`
    const filePath = join(archiveRoot(), relative)
    await mkdir(join(archiveRoot(), articleSlug), { recursive: true })
    await writeFile(filePath, body, 'utf8')

    const replicas = []
    const mirror = (process.env.ARCHIVE_MIRROR_URL || '').trim()
    if (mirror) {
      try {
        const response = await fetchImpl(mirror.replace(/\/+$/, '') + '/' + encodeURIComponent(articleSlug) + '/' + encodeURIComponent(`revision-${revision.revisionNumber}.json`), {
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

  return {
    // Authenticated (author of current revision or any contributor for their
    // own articles' history): archive the article's current or a given
    // revision, or all unarchived revisions when revision is omitted and
    // `all: true`.
    async archiveArticle(ownerAddress, slug, input = {}) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')

      if (input.all === true) {
        const pending = await listUnarchivedRevisions(db, { limit: 500 })
        const forArticle = pending.filter((row) => row.articleSlug === article.slug)
        const results = []
        for (const row of forArticle) {
          results.push(toRecord(await archiveRevisionRow(row, article.slug)))
        }
        return { articleSlug: article.slug, archived: results.length, items: results }
      }

      let revision
      if (input.revisionId) {
        if (!UUID_PATTERN.test(String(input.revisionId))) throw badRequest('revisionId must be a UUID.')
        revision = await getRevisionById(db, article.id, input.revisionId)
      } else if (input.revisionNumber !== undefined && input.revisionNumber !== null) {
        const number = Number(input.revisionNumber)
        if (!Number.isInteger(number) || number < 1) throw badRequest('revisionNumber must be a positive integer.')
        revision = await getRevisionByNumber(db, article.id, number)
      } else {
        revision = await getRevisionById(db, article.id, article.revisionId)
      }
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

    async status() {
      const stats = await getArchiveStats(db)
      return {
        ...stats,
        lastArchivedAt: stats.lastArchivedAt ? iso(stats.lastArchivedAt) : null,
        storage: archiveRoot(),
        mirrorConfigured: Boolean((process.env.ARCHIVE_MIRROR_URL || '').trim()),
        policy: {
          retention: 'permanent',
          granularity: 'every published revision snapshot',
          integrity: 'sha256 content hash per snapshot; chain hashes preserved in revision records',
        },
      }
    },
  }
}
