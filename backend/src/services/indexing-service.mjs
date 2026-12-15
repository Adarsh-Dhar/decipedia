import { hashArticleContent } from '../content-hash.mjs'
import { insertActivityEvent } from '../repositories/activity-repository.mjs'
import { createNotification } from '../repositories/notification-repository.mjs'
import { upsertSearchDocument } from '../repositories/search-repository.mjs'
import { findTopicBySlugOrName, createTopic } from '../repositories/topic-repository.mjs'
import { markPublicationIntentConfirmed } from '../repositories/publication-repository.mjs'
import { notificationEnabled, listTopicFollowerAddresses } from '../repositories/account-repository.mjs'
import { recordReputationEvent } from './reputation-service.mjs'
import { recordEngagementForActor } from './analytics-service.mjs'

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

  await notifyTopicFollowers(client, {
    topicId,
    slug,
    title,
    authorId,
    created,
    sourceEventId: eventId,
  })

  // Server-side engagement counter: a published revision is a revision event.
  await recordEngagementForActor(client, {
    articleId,
    event: 'revision',
    actorKey: authorId || 'system',
  })

  return { articleId, revisionId, revisionNumber, contentHash, eventId, created }
}

// Notifies wallets following the article's topic about the new revision.
// The author is excluded and each recipient's notify_followed_topics
// preference is honored. sourceEventId dedupes retries through the
// notifications_source_event_uq index.
async function notifyTopicFollowers(client, { topicId, slug, title, authorId, created, sourceEventId }) {
  if (!topicId || !sourceEventId) return
  const author = authorId
    ? await client.query(
        `select owner_address as "ownerAddress" from content.contributors where id = $1::uuid limit 1`,
        [authorId],
      )
    : { rows: [] }
  const authorAddress = author.rows[0]?.ownerAddress || null
  const followers = await listTopicFollowerAddresses(client, topicId)
  for (const follower of followers) {
    if (follower === authorAddress) continue
    // eslint-disable-next-line no-await-in-loop
    if (!(await notificationEnabled(client, follower, 'notify_followed_topics'))) continue
    // eslint-disable-next-line no-await-in-loop
    try {
      await createNotification(client, {
        recipientAddress: follower,
        title: 'New article in a followed topic',
        body: `"${title}" was published.${created ? '' : ' A new revision is available.'}`,
        targetUrl: `/articles/${slug}`,
        sourceEventId,
      })
    } catch (error) {
      if (error?.code !== '23505') throw error
    }
  }
}

function topicSlugFor(name) {
  const slug = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '')
  return slug || 'topic'
}

async function resolveTopicForSnapshot(client, snapshot) {
  if (snapshot.topicId) {
    const existing = await client.query(`select id, name from content.topics where id = $1::uuid limit 1`, [snapshot.topicId])
    if (existing.rows[0]) return existing.rows[0]
  }
  const topicName = snapshot.article?.topic || 'General'
  const found = await findTopicBySlugOrName(client, topicName)
  if (found) return found
  return createTopic(client, { slug: topicSlugFor(topicName), name: topicName })
}

async function revisionByArticleAndHash(client, articleId, contentHash) {
  const result = await client.query(
    `select id, revision_number, verification_status from content.article_revisions
      where article_id = $1::uuid and content_hash = $2 limit 1`,
    [articleId, contentHash],
  )
  return result.rows[0] || null
}

// Atomically publishes a chain-verified publication intent. The caller must
// already have run verifyPublicationTransaction successfully; this function
// trusts only the frozen intent snapshot and the verified on-chain revision.
export async function publishConfirmedPublication(client, { intent, transactionHash }) {
  const locked = await client.query(
    `select id, status, slug, snapshot, content_hash as "contentHash",
            expected_wallet_address as "expectedWalletAddress",
            expected_revision_number as "expectedRevisionNumber",
            contributor_id as "contributorId", chain_id as "chainId",
            article_id as "articleId", revision_id as "revisionId"
       from content.publication_intents
      where id = $1::uuid
      for update`,
    [intent.id],
  )
  const current = locked.rows[0]
  if (!current) throw new Error('Publication intent not found.')
  if (current.status === 'confirmed') {
    return { alreadyConfirmed: true, articleId: current.articleId, revisionId: current.revisionId }
  }
  if (!['submitted', 'indexing'].includes(current.status)) {
    throw new Error(`Publication intent is ${current.status}, not ready for indexing.`)
  }

  const snapshot = current.snapshot || {}
  const articleSnapshot = snapshot.article || {}
  const topic = await resolveTopicForSnapshot(client, snapshot)
  const published = await publishArticleRevision(client, {
    slug: current.slug,
    title: articleSnapshot.title,
    summary: articleSnapshot.summary,
    topicId: topic.id,
    topicName: articleSnapshot.topic || topic.name,
    tags: articleSnapshot.tags || [],
    content: articleSnapshot.content,
    references: articleSnapshot.references || [],
    // A reviewed merge credits the proposer as content author; the signing
    // merger is recorded separately in revision_attributions.
    authorId: snapshot.proposerContributorId || current.contributorId,
    revisionSummary: snapshot.revisionSummary,
  })

  let articleId = published?.articleId
  let revisionId = published?.revisionId
  if (!published) {
    const article = await findArticleBySlug(client, current.slug)
    if (!article) throw new Error('Confirmed publication could not be matched to article state.')
    articleId = article.id
    const existing = await revisionByArticleAndHash(client, articleId, current.contentHash)
    if (!existing) throw new Error('Confirmed content hash is missing from the article revisions.')
    if (current.expectedRevisionNumber != null && Number(existing.revision_number) !== Number(current.expectedRevisionNumber)) {
      throw new Error('Confirmed revision number does not match the publication intent.')
    }
    revisionId = existing.id
  } else if (Number(published.revisionNumber) !== Number(current.expectedRevisionNumber)) {
    throw new Error('Confirmed revision number does not match the publication intent.')
  }

  if (published && published.contentHash !== current.contentHash) {
    throw new Error('Backend content hash does not match the publication intent.')
  }

  await recordChainConfirmation(client, {
    revisionId,
    transactionHash,
    verificationStatus: 'verified',
  })
  if (snapshot.proposalId) {
    await client.query(
      `insert into content.revision_attributions (revision_id, proposal_id, proposer_id, merged_by_id, review_hash)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5)
       on conflict (revision_id) do nothing`,
      [revisionId, snapshot.proposalId, snapshot.proposerContributorId || null, current.contributorId, snapshot.reviewHash || null],
    )
    await client.query(
      `update content.edit_proposals
          set status = 'merged', merged_revision_id = $2::uuid, merged_by_id = $3::uuid,
              merged_at = coalesce(merged_at, now()), updated_at = now()
        where id = $1::uuid and status in ('open', 'approved')`,
      [snapshot.proposalId, revisionId, current.contributorId],
    )
    // Preserve co-author attribution: every contributor credited on the
    // proposal (proposer + workspace collaborators) plus the merging owner.
    await client.query(
      `insert into content.revision_contributors (revision_id, contributor_id, role)
       select $1::uuid, pc.contributor_id,
              case when pc.contributor_id = $3::uuid then 'proposer' else 'collaborator' end
         from content.proposal_contributors pc
        where pc.proposal_id = $2::uuid
       on conflict do nothing`,
      [revisionId, snapshot.proposalId, snapshot.proposerContributorId || null],
    )
    if (current.contributorId) {
      await client.query(
        `insert into content.revision_contributors (revision_id, contributor_id, role)
         values ($1::uuid, $2::uuid, 'merger')
         on conflict do nothing`,
        [revisionId, current.contributorId],
      )
    }
  }
  if (snapshot.forkOf?.sourceArticleId && snapshot.forkOf?.sourceRevisionId) {
    await client.query(
      `insert into content.article_forks (fork_article_id, source_article_id, source_revision_id, forked_by_id)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid)
       on conflict (fork_article_id) do nothing`,
      [articleId, snapshot.forkOf.sourceArticleId, snapshot.forkOf.sourceRevisionId, current.contributorId],
    )
  }
  await markPublicationIntentConfirmed(client, { id: current.id, articleId, revisionId })
  return { articleId, revisionId, revisionNumber: published?.revisionNumber || null, contentHash: current.contentHash }
}

// Trusted indexer entry point. Call ONLY after the indexer has independently
// verified the chain transaction, the realm and the content hash. Records the
// confirmation on the immutable revision (verification columns are the only
// mutable fields), emits a 'revision-published' activity event and notifies
// the author when their account is linked.
//
// Idempotent: 'verified' is terminal — a repeated confirmation for an
// already-verified revision returns the existing state without inserting
// duplicate events or notifications. Concurrent retries are additionally
// protected by the activity_events_revision_published_uq and
// notifications_source_event_uq unique indexes.
export async function recordChainConfirmation(client, { revisionId, transactionHash, verificationStatus = 'verified' }) {
  if (!['verified', 'failed'].includes(verificationStatus)) {
    throw new Error('verificationStatus must be verified or failed.')
  }
  if (typeof transactionHash !== 'string' || transactionHash.trim().length === 0 || transactionHash.length > 200) {
    throw new Error('A transaction hash is required.')
  }
  const txHash = transactionHash.trim()

  const revision = await client.query(
    `select rv.id, rv.article_id, rv.title, rv.verification_status, rv.transaction_hash, a.slug as article_slug,
            rv.author_id, rv.topic_id, c.owner_address
       from content.article_revisions rv
       join content.articles a on a.id = rv.article_id
       left join content.contributors c on c.id = rv.author_id
      where rv.id = $1::uuid`,
    [revisionId],
  )
  const row = revision.rows[0]
  if (!row) return null

  // A verified revision is final: indexer retries must not re-emit events,
  // re-notify, or overwrite the recorded transaction hash.
  if (row.verification_status === 'verified') {
    const existing = await client.query(
      `select id from content.activity_events
        where revision_id = $1::uuid and type = 'revision-published'
        order by created_at desc limit 1`,
      [revisionId],
    )
    return { revisionId, eventId: existing.rows[0]?.id || null, verificationStatus: 'verified', alreadyConfirmed: true }
  }
  // Same failed confirmation retried: nothing to change.
  if (row.verification_status === 'failed' && row.transaction_hash === txHash) {
    const existing = await client.query(
      `select id from content.activity_events
        where revision_id = $1::uuid and type = 'revision-published'
        order by created_at desc limit 1`,
      [revisionId],
    )
    return { revisionId, eventId: existing.rows[0]?.id || null, verificationStatus: 'failed', alreadyConfirmed: true }
  }

  await client.query(
    `update content.article_revisions
        set verification_status = $2, transaction_hash = $3
      where id = $1::uuid`,
    [revisionId, verificationStatus, txHash],
  )

  // activity_events.actor_id is NOT NULL; revisions whose author was removed
  // still get their verification columns updated but emit no event.
  if (!row.author_id) return { revisionId, eventId: null, verificationStatus }

  const eventId = await insertConfirmationEvent(client, {
    type: 'revision-published',
    actorId: row.author_id,
    articleId: row.article_id,
    revisionId,
    summary: verificationStatus === 'verified'
      ? `"${row.title}" confirmed on-chain`
      : `On-chain verification failed for "${row.title}"`,
    transactionHash: txHash,
    verificationStatus,
  })

  // Credit the author for a chain-verified contribution.
  if (verificationStatus === 'verified') {
    await recordReputationEvent(client, {
      contributorId: row.author_id,
      eventType: 'verified_contribution',
      topicId: row.topic_id || null,
      articleId: row.article_id,
      idempotencyKey: `verified_contribution:${revisionId}`,
      detail: { revisionId, transactionHash: txHash },
    })
  }

  if (verificationStatus === 'verified' && row.owner_address && eventId
      && await notificationEnabled(client, row.owner_address, 'notify_article_updates')) {
    await insertConfirmationNotification(client, {
      recipientAddress: row.owner_address,
      title: 'Article verified',
      body: `"${row.title}" was verified on-chain.`,
      targetUrl: `/articles/${row.article_slug}`,
      sourceEventId: eventId,
    })
  }

  return { revisionId, eventId, verificationStatus }
}

// Inserts the confirmation activity event, tolerating a concurrent retry that
// already committed the single allowed 'revision-published' event for this
// revision (unique index activity_events_revision_published_uq).
async function insertConfirmationEvent(client, event) {
  try {
    return await insertActivityEvent(client, event)
  } catch (error) {
    if (error?.code !== '23505') throw error
    const existing = await client.query(
      `select id from content.activity_events
        where revision_id = $1::uuid and type = 'revision-published'
        order by created_at desc limit 1`,
      [event.revisionId],
    )
    return existing.rows[0]?.id || null
  }
}

// Inserts the author notification, tolerating the
// notifications_source_event_uq unique index on concurrent retries.
async function insertConfirmationNotification(client, notification) {
  try {
    await createNotification(client, notification)
  } catch (error) {
    if (error?.code !== '23505') throw error
  }
}
