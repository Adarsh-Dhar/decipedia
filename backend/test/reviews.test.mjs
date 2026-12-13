import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { createApiServer } from '../src/app.mjs'
import { hashArticleContent } from '../src/content-hash.mjs'

// Integration tests require a real PostgreSQL database with the content
// schema applied. Set DECIPEDIA_TEST_DATABASE_URL (or DATABASE_URL) to run
// them; otherwise the suite is skipped.
const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL || process.env.DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

const AUTHOR = 'rev-author-wallet'
const REVIEWER_A = 'rev-reviewer-a-wallet'
const REVIEWER_B = 'rev-reviewer-b-wallet'
const OUTSIDER = 'rev-outsider-wallet'

let pool
let apiServer
let baseUrl

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return `http://127.0.0.1:${server.address().port}`
}

const tokens = new Map([
  ['author-token', AUTHOR],
  ['reviewer-a-token', REVIEWER_A],
  ['reviewer-b-token', REVIEWER_B],
  ['outsider-token', OUTSIDER],
  ['ghost-token', 'rev-ghost-wallet'],
])

async function json(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return { status: response.status, body: await response.json() }
}

async function seed(client) {
  const topic = await client.query(
    `insert into content.topics (slug, name, description) values ('rev-topic', 'Review Topic', 'Reviews.') returning id`,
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
  const authorId = await mkContributor('rev-author', AUTHOR)
  const reviewerAId = await mkContributor('rev-reviewer-a', REVIEWER_A)
  const reviewerBId = await mkContributor('rev-reviewer-b', REVIEWER_B)
  await mkContributor('rev-outsider', OUTSIDER)

  const article = await client.query(
    `insert into content.articles (slug, status) values ('rev-article', 'published') returning id`,
  )
  const articleId = article.rows[0].id
  const snapshot = {
    title: 'Review Article', summary: 'Under review.', topic: 'Review Topic',
    tags: [], content: '# Review\n\nBody.', references: [],
  }
  const revision = await client.query(
    `insert into content.article_revisions
       (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, verification_status)
     values ($1, 1, $2, $3, $4, $5, '{}', $6, '{}', 'initial', $7, 'unverified')
     returning id`,
    [articleId, authorId, snapshot.title, snapshot.summary, topicId, snapshot.content, hashArticleContent(snapshot)],
  )
  await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, articleId])
  return { articleId, revisionId: revision.rows[0].id, authorId, reviewerAId, reviewerBId }
}

suite('article reviews API (requires DECIPEDIA_TEST_DATABASE_URL)', () => {
  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    const client = await pool.connect()
    try {
      await client.query(`delete from content.article_reviews where request_id in (select id from content.article_review_requests where article_id in (select id from content.articles where slug like 'rev-%'))`)
      await client.query(`delete from content.article_review_requests where article_id in (select id from content.articles where slug like 'rev-%')`)
      await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'rev-%')`)
      await client.query(`delete from content.articles where slug like 'rev-%'`)
      await client.query(`delete from content.contributors where username like 'rev-%'`)
      await client.query(`delete from content.topics where slug like 'rev-%'`)
      await seed(client)
    } finally {
      client.release()
    }

    const verifyAccessToken = async (token) => {
      const walletAddress = tokens.get(token)
      if (!walletAddress) throw new Error('bad token')
      return { userId: walletAddress, walletAddress, role: 'authenticated' }
    }
    apiServer = createApiServer({ verifyAccessToken, allowedOrigins: [], db: { query: (t, v) => pool.query(t, v) } })
    baseUrl = await listen(apiServer)
  })

  after(async () => {
    if (apiServer?.listening) await new Promise((resolve) => apiServer.close(resolve))
    if (pool) {
      const client = await pool.connect()
      try {
        await client.query(`delete from content.article_reviews where request_id in (select id from content.article_review_requests where article_id in (select id from content.articles where slug like 'rev-%'))`)
        await client.query(`delete from content.article_review_requests where article_id in (select id from content.articles where slug like 'rev-%')`)
        await client.query(`set session_replication_role = 'replica'`)
        try {
          await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'rev-%')`)
        } finally {
          await client.query(`set session_replication_role = 'origin'`)
        }
        await client.query(`delete from content.articles where slug like 'rev-%'`)
        await client.query(`delete from content.contributors where username like 'rev-%'`)
        await client.query(`delete from content.topics where slug like 'rev-%'`)
      } finally {
        client.release()
        await pool.end()
      }
    }
  })

  it('returns an empty public review summary for an article', async () => {
    const { status, body } = await json('/v1/articles/rev-article/reviews')
    assert.equal(status, 200)
    assert.equal(body.articleSlug, 'rev-article')
    assert.equal(body.summary.reviewCount, 0)
    assert.deepEqual(body.items, [])
  })

  it('rejects review requests without authentication or a contributor profile', async () => {
    assert.equal((await json('/v1/me/articles/rev-article/review-requests', { method: 'POST', body: {} })).status, 401)
    // ghost has no contributor profile at all.
    const noProfile = await json('/v1/me/articles/rev-article/review-requests', { method: 'POST', token: 'ghost-token', body: {} })
    assert.equal(noProfile.status, 400)
  })

  it('enforces the author-only rule for review requests', async () => {
    // The outsider has a contributor profile but did not author the current
    // revision, so they cannot occupy the article's open review request.
    const outsider = await json('/v1/me/articles/rev-article/review-requests', { method: 'POST', token: 'outsider-token', body: {} })
    assert.equal(outsider.status, 403)

    // The revision author can request a review of their own revision.
    const author = await json('/v1/me/articles/rev-article/review-requests', { method: 'POST', token: 'author-token', body: {} })
    assert.equal(author.status, 201)
    assert.equal(author.body.request.status, 'open')

    // A second request for the same revision conflicts.
    const again = await json('/v1/me/articles/rev-article/review-requests', { method: 'POST', token: 'author-token', body: {} })
    assert.equal(again.status, 409)
  })

  it('lets two different contributors review the same revision', async () => {
    // Ensure an open request exists (created by the author above).
    const inboxA = await json('/v1/me/review-requests', { token: 'reviewer-a-token' })
    assert.equal(inboxA.status, 200)
    const request = inboxA.body.items.find((item) => item.articleSlug === 'rev-article' && item.status === 'open')
    assert.ok(request, 'expected an open review request in the inbox')

    const first = await json(`/v1/me/review-requests/${request.id}/reviews`, {
      method: 'POST', token: 'reviewer-a-token',
      body: { verdict: 'approved', summary: 'Accurate and well sourced.' },
    })
    assert.equal(first.status, 201)

    // Duplicate review by the same contributor is rejected.
    const duplicate = await json(`/v1/me/review-requests/${request.id}/reviews`, {
      method: 'POST', token: 'reviewer-a-token',
      body: { verdict: 'rejected', summary: 'Changed my mind.' },
    })
    assert.equal(duplicate.status, 409)

    const second = await json(`/v1/me/review-requests/${request.id}/reviews`, {
      method: 'POST', token: 'reviewer-b-token',
      body: { verdict: 'changes_requested', summary: 'Add a citation for the main claim.' },
    })
    assert.equal(second.status, 201)

    // The author of the revision cannot review it.
    const selfReview = await json(`/v1/me/review-requests/${request.id}/reviews`, {
      method: 'POST', token: 'author-token',
      body: { verdict: 'approved', summary: 'Self review.' },
    })
    assert.equal(selfReview.status, 403)

    const publicView = await json('/v1/articles/rev-article/reviews')
    assert.equal(publicView.body.summary.reviewCount, 2)
    assert.equal(publicView.body.summary.approved, 1)
    assert.equal(publicView.body.summary.changesRequested, 1)
    const reviewers = publicView.body.items.flatMap((item) => item.reviews).map((review) => review.reviewer?.username).sort()
    assert.deepEqual(reviewers, ['rev-reviewer-a', 'rev-reviewer-b'])
  })

  it('creates a review notification for the requester', async () => {
    const notices = await json('/v1/me/notifications?limit=50', { token: 'author-token' })
    assert.equal(notices.status, 200)
    assert.ok(notices.body.items.some((item) => item.title === 'New review received'))
  })
})
