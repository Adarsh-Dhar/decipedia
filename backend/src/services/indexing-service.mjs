import { hashArticleContent } from '../content-hash.mjs'
import { insertActivityEvent } from '../repositories/activity-repository.mjs'
import { createNotification } from '../repositories/notification-repository.mjs'
import { upsertSearchDocument } from '../repositories/search-repository.mjs'

// Centralized publication/indexing pipeline.
//
// Every function accepts a pg client (or pool) and is designed to run inside
// a caller-managed transaction so a revision, its activity event, its
// notifications and its search-index entry commit or roll back together.
//
// Trust boundary: editorial ingestion (importer, future draft API) only ever
// creates 'unverified' revisions. Only recordChainConfirmation — invoked by a
// trusted chain indexer after it has independently fetched and validated the
// transaction, realm and content hash — may set verification_status.

async function findArticleBySlug(client, slug) {
  const result = await client.query(`select id from content.articles where slug = $1`, [slug])
  return result.rows[0] || null
}

async function latestRevision(client, articleId) {
  const result = await client.query(
    `select revision_number, content_hash from content.article_revisions
      where article_id = $1 order by revision_number desc limit 1`,
    [articleId],
  )
  return result.rows[0] || null
}

// Inserts a new immutable revision for an article (creating the article row
// when needed), points articles.current_revision_id at it, records the
// activity event and synchronizes the search index — all on `client`.
// Returns { articleId, revisionId, revisionNumber, contentHash, eventId,
// created } or null when the content hash is unchanged (idempotent re-run).
export async function publishArticleRevision(client, {
  slug,
  title,
  summary,
  topicId,
  topicName,
  tags = [],
  content,
  references = [],
  authorId,
  revisionSummary,
}) {
  const snapshot = { title, summary, topic: topicName, tags, content, references }
  const contentHash = hashArticleContent(snapshot)

  const existing = await findArticleBySlug(client, slug)
  let articleId
  let revisionNumber = 1
  let previousHash = null
  let created = false

  if (existing) {
    articleId = existing.id
    const latest = await latestRevision(client, articleId)
    if (latest?.content_hash === contentHash) return null
    revisionNumber = (latest?.revision_number || 0) + 1
    previousHash = latest?.content_hash || null
  } else {
    const inserted = await client.query(
      `insert into content.articles (slug, status) values ($1, 'published') returning id`,
      [slug],
    )
    articleId = inserted.rows[0].id
    created = true
  }

  const revision = await client.query(
    `insert into content.article_revisions
       (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls,
        revision_summary, content_hash, previous_content_hash, verification_status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'unverified')
     returning id`,
    [articleId, revisionNumber, authorId, title, summary, topicId, tags, content, references,
      revisionSummary || (created ? 'Initial publication' : 'Updated publication'),
      contentHash, previousHash],
  )
  const revisionId = revision.rows[0].id

  await client.query(
    `update content.articles set current_revision_id = $1, updated_at = now() where id = $2`,
    [revisionId, articleId],
  )

  const eventType = created ? 'article-created' : 'article-updated'
  const eventId = await insertActivityEvent(client, {
    type: eventType,
    actorId: authorId,
    articleId,
    revisionId,
    summary: created ? `Published "${title}"` : `Updated "${title}"`,
    verificationStatus: 'unverified',
  })

  await upsertSearchDocument(client, {
    resourceType: 'article',
    resourceId: articleId,
    title,
    body: `${summary} ${tags.join(' ')} ${content}`,
  })

  return { articleId, revisionId, revisionNumber, contentHash, eventId, created }
}

// Trusted indexer entry point. Call ONLY after the indexer has independently
// verified the chain transaction, the realm and the content hash. Records the
// confirmation on the immutable revision (verification columns are the only
// mutable fields), emits a 'revision-published' activity event and notifies
// the author when their account is linked.
export async function recordChainConfirmation(client, { revisionId, transactionHash, verificationStatus = 'verified' }) {
  if (!['verified', 'failed'].includes(verificationStatus)) {
    throw new Error('verificationStatus must be verified or failed.')
  }
  if (typeof transactionHash !== 'string' || transactionHash.trim().length === 0 || transactionHash.length > 200) {
    throw new Error('A transaction hash is required.')
  }

  const revision = await client.query(
    `select rv.id, rv.article_id, rv.title, rv.verification_status, a.slug as article_slug,
            rv.author_id, c.auth_user_id
       from content.article_revisions rv
       join content.articles a on a.id = rv.article_id
       left join content.contributors c on c.id = rv.author_id
      where rv.id = $1::uuid`,
    [revisionId],
  )
  const row = revision.rows[0]
  if (!row) return null

  await client.query(
    `update content.article_revisions
        set verification_status = $2, transaction_hash = $3
      where id = $1::uuid`,
    [revisionId, verificationStatus, transactionHash.trim()],
  )

  // activity_events.actor_id is NOT NULL; revisions whose author was removed
  // still get their verification columns updated but emit no event.
  if (!row.author_id) return { revisionId, eventId: null, verificationStatus }

  const eventId = await insertActivityEvent(client, {
    type: 'revision-published',
    actorId: row.author_id,
    articleId: row.article_id,
    revisionId,
    summary: verificationStatus === 'verified'
      ? `"${row.title}" confirmed on-chain`
      : `On-chain verification failed for "${row.title}"`,
    transactionHash: transactionHash.trim(),
    verificationStatus,
  })

  if (verificationStatus === 'verified' && row.auth_user_id) {
    await createNotification(client, {
      recipientUserId: row.auth_user_id,
      title: 'Article verified',
      body: `"${row.title}" was verified on-chain.`,
      targetUrl: `/articles/${row.article_slug}`,
      sourceEventId: eventId,
    })
  }

  return { revisionId, eventId, verificationStatus }
}
