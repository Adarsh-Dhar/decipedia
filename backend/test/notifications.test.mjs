import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { hashArticleContent } from '../src/content-hash.mjs'
import { recordChainConfirmation } from '../src/services/indexing-service.mjs'
import { createReviewService } from '../src/services/review-service.mjs'
import { createDiscussionService } from '../src/services/discussion-service.mjs'

// Integration tests require a real PostgreSQL database with the content
// schema applied. Set DECIPEDIA_TEST_DATABASE_URL (or DATABASE_URL) to run
// them; otherwise the suite is skipped.
const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL || process.env.DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

const AUTHOR = 'ntf-author-wallet'
const REQUESTER = 'ntf-requester-wallet'
const REVIEWER = 'ntf-reviewer-wallet'
const COMMENTER = 'ntf-commenter-wallet'

let pool
let seeded = {}

async function setPreference(ownerAddress, column, value) {
  await pool.query(
    `insert into content.account_preferences (owner_address, ${column})
     values ($1, $2)
     on conflict (owner_address) do update set ${column} = excluded.${column}, updated_at = now()`,
    [ownerAddress, value],
  )
}

async function notificationCount(ownerAddress) {
  const result = await pool.query(
    `select count(*)::int as count from content.notifications where recipient_address = $1`,
    [ownerAddress],
  )
  return result.rows[0].count
}

suite('notification preference flags (requires DECIPEDIA_TEST_DATABASE_URL)', () => {
  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    const client = await pool.connect()
    try {
      await cleanup(client)
      const topic = await client.query(
        `insert into content.topics (slug, name) values ('ntf-topic', 'Notify Topic') returning id`,
      )
      const topicId = topic.rows[0].id
      const mkContributor = async (username, owner) => {
        const result = await client.query(
          `insert into content.contributors (username, name, owner_address, wallet_address, is_public)
           values ($1, $2, $3, $3, true) returning id`,
          [username, username, owner],
        )
        return result.rows[0].id
      }
      const authorId = await mkContributor('ntf-author', AUTHOR)
      const requesterId = await mkContributor('ntf-requester', REQUESTER)
      const reviewerId = await mkContributor('ntf-reviewer', REVIEWER)
      await mkContributor('ntf-commenter', COMMENTER)

      const mkArticle = async (slug, authorContributorId) => {
        const article = await client.query(
          `insert into content.articles (slug, status) values ($1, 'published') returning id`,
          [slug],
        )
        const articleId = article.rows[0].id
        const snapshot = {
          title: `Notify ${slug}`, summary: 'Prefs.', topic: 'Notify Topic',
          tags: [], content: `# ${slug}\n\nBody.`, references: [],
        }
        const revision = await client.query(
          `insert into content.article_revisions
             (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, verification_status)
           values ($1, 1, $2, $3, $4, $5, '{}', $6, '{}', 'initial', $7, 'unverified')
           returning id`,
          [articleId, authorContributorId, snapshot.title, snapshot.summary, topicId, snapshot.content, hashArticleContent(snapshot)],
        )
        await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, articleId])
        return { articleId, revisionId: revision.rows[0].id }
      }

      seeded.updateArticle = await mkArticle('ntf-update-article', authorId)
      seeded.reviewArticle = await mkArticle('ntf-review-article', authorId)
      seeded.discussionArticle = await mkArticle('ntf-discussion-article', authorId)
      seeded.authorId = authorId
      seeded.requesterId = requesterId
      seeded.reviewerId = reviewerId
    } finally {
      client.release()
    }
  })

  after(async () => {
    if (pool) {
      const client = await pool.connect()
      try {
        await cleanup(client)
      } finally {
        client.release()
        await pool.end()
      }
    }
  })

  it('notify_article_updates gates the on-chain verification notice', async () => {
    const before = await notificationCount(AUTHOR)
    await recordChainConfirmation(pool, {
      revisionId: seeded.updateArticle.revisionId,
      transactionHash: 'ntf-tx-1',
      verificationStatus: 'verified',
    })
    assert.equal(await notificationCount(AUTHOR), before + 1)

    // Opt out, publish a second revision on the same article, confirm it.
    await setPreference(AUTHOR, 'notify_article_updates', false)
    const client = await pool.connect()
    try {
      const snapshot = {
        title: 'Notify ntf-update-article v2', summary: 'Prefs.', topic: 'Notify Topic',
        tags: [], content: '# v2\n\nBody.', references: [],
      }
      const revision = await client.query(
        `insert into content.article_revisions
           (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, verification_status)
         values ($1, 2, $2, $3, $4, $5, '{}', $6, '{}', 'update', $7, 'unverified')
         returning id`,
        [seeded.updateArticle.articleId, seeded.authorId, snapshot.title, snapshot.summary,
          (await client.query(`select topic_id from content.article_revisions where id = $1`, [seeded.updateArticle.revisionId])).rows[0].topic_id,
          snapshot.content, hashArticleContent(snapshot)],
      )
      await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, seeded.updateArticle.articleId])
      const count = await notificationCount(AUTHOR)
      await recordChainConfirmation(pool, {
        revisionId: revision.rows[0].id,
        transactionHash: 'ntf-tx-2',
        verificationStatus: 'verified',
      })
      assert.equal(await notificationCount(AUTHOR), count)
    } finally {
      client.release()
    }
  })

  it('notify_review_activity gates review notifications', async () => {
    const sent = []
    const reviews = createReviewService(pool, { notify: async (params) => sent.push(params) })

    // Only the revision author may open a review request.
    await assert.rejects(
      () => reviews.requestReview(REQUESTER, 'ntf-review-article'),
      (error) => error.status === 403,
    )

    // Default (no preference row): the requester is notified.
    const request = await reviews.requestReview(AUTHOR, 'ntf-review-article')
    await reviews.submitReview(REVIEWER, request.request.id, { verdict: 'approved', summary: 'Looks good.' })
    assert.equal(sent.length, 1)
    assert.equal(sent[0].recipientAddress, AUTHOR)

    // Opt out: a second request on a fresh article produces no notification.
    await setPreference(AUTHOR, 'notify_review_activity', false)
    const client = await pool.connect()
    try {
      const snapshot = {
        title: 'Notify ntf-review-article-2', summary: 'Prefs.', topic: 'Notify Topic',
        tags: [], content: '# two\n\nBody.', references: [],
      }
      const article = await client.query(
        `insert into content.articles (slug, status) values ('ntf-review-article-2', 'published') returning id`,
      )
      const revision = await client.query(
        `insert into content.article_revisions
           (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, verification_status)
         values ($1, 1, $2, $3, $4, $5, '{}', $6, '{}', 'initial', $7, 'unverified')
         returning id`,
        [article.rows[0].id, seeded.authorId, snapshot.title, snapshot.summary,
          (await client.query(`select topic_id from content.article_revisions where id = $1`, [seeded.reviewArticle.revisionId])).rows[0].topic_id,
          snapshot.content, hashArticleContent(snapshot)],
      )
      await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, article.rows[0].id])
    } finally {
      client.release()
    }
    const second = await reviews.requestReview(AUTHOR, 'ntf-review-article-2')
    await reviews.submitReview(REVIEWER, second.request.id, { verdict: 'changes_requested', summary: 'Fix citations.' })
    assert.equal(sent.length, 1)
  })

  it('notify_discussion_replies gates reply notifications', async () => {
    const sent = []
    const discussions = createDiscussionService(pool, { notify: async (params) => sent.push(params) })

    // Parent comment by the article author; a commenter reply notifies the
    // parent author while the preference is at its default (on).
    const parent = await discussions.create(AUTHOR, 'ntf-discussion-article', { body: 'Parent comment.' })
    await discussions.create(COMMENTER, 'ntf-discussion-article', {
      body: 'First reply.', parentId: parent.discussion.id,
    })
    assert.ok(sent.some((params) => params.recipientAddress === AUTHOR))

    // Opt out: further replies produce no notification for the author.
    await setPreference(AUTHOR, 'notify_discussion_replies', false)
    const count = sent.length
    await discussions.create(COMMENTER, 'ntf-discussion-article', {
      body: 'Second reply.', parentId: parent.discussion.id,
    })
    assert.equal(sent.length, count)
  })
})

async function cleanup(client) {
  await client.query(`delete from content.discussion_moderation_actions where discussion_id in (select id from content.article_discussions where article_id in (select id from content.articles where slug like 'ntf-%'))`)
  await client.query(`delete from content.discussion_reports where discussion_id in (select id from content.article_discussions where article_id in (select id from content.articles where slug like 'ntf-%'))`)
  await client.query(`delete from content.article_discussions where article_id in (select id from content.articles where slug like 'ntf-%')`)
  await client.query(`delete from content.article_reviews where request_id in (select id from content.article_review_requests where article_id in (select id from content.articles where slug like 'ntf-%'))`)
  await client.query(`delete from content.article_review_requests where article_id in (select id from content.articles where slug like 'ntf-%')`)
  await client.query(`delete from content.notifications where recipient_address like 'ntf-%'`)
  await client.query(`delete from content.account_preferences where owner_address like 'ntf-%'`)
  await client.query(`set session_replication_role = 'replica'`)
  try {
    await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'ntf-%')`)
  } finally {
    await client.query(`set session_replication_role = 'origin'`)
  }
  await client.query(`delete from content.articles where slug like 'ntf-%'`)
  await client.query(`delete from content.contributors where username like 'ntf-%'`)
  await client.query(`delete from content.topics where slug like 'ntf-%'`)
}
