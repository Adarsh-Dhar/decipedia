import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { createApiServer } from '../src/app.mjs'
import { hashArticleContent } from '../src/content-hash.mjs'
import { publishArticleRevision, recordChainConfirmation } from '../src/services/indexing-service.mjs'

// Integration tests require a real PostgreSQL database with the content
// schema applied. Set DECIPEDIA_TEST_DATABASE_URL (or DATABASE_URL) to run
// them; otherwise the suite is skipped.
const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL || process.env.DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

const TEST_USER_ID = '11111111-2222-4333-8444-555555555555'
const OTHER_USER_ID = '99999999-8888-4777-8666-555555555555'
const CLAIM_TOKEN = 'test-claim-token-0001'
const OTHER_CLAIM_TOKEN = 'other-claim-token-9999'

function claimTokenHash(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

let pool
let apiServer
let baseUrl
let seeded = null

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return `http://127.0.0.1:${server.address().port}`
}

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options)
}

async function ensureAuthUser(client, id, email) {
  try {
    await client.query(
      `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), now(), now())
       on conflict (id) do nothing`,
      [id, email],
    )
  } catch {
    await client.query(`insert into auth.users (id) values ($1) on conflict (id) do nothing`, [id])
  }
}

async function json(path, options) {
  const response = await request(path, options)
  return { status: response.status, body: await response.json() }
}

function articleContent(number) {
  return {
    title: `Test Article ${number}`,
    summary: `Summary for test article ${number}.`,
    topic: 'Cryptography',
    tags: ['test', number === 1 ? 'alpha' : 'beta'],
    content: `# Test Article ${number}\n\nBody of revision content number ${number}. `.repeat(50),
    references: ['https://example.com/reference'],
  }
}

async function insertRevision(client, { articleId, number, authorId, topicId, snapshot, summary, previousHash = null }) {
  const contentHash = hashArticleContent(snapshot)
  const result = await client.query(
    `insert into content.article_revisions
       (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, previous_content_hash, verification_status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'unverified')
     returning id`,
    [articleId, number, authorId, snapshot.title, snapshot.summary, topicId, snapshot.tags, snapshot.content, snapshot.references, summary, contentHash, previousHash],
  )
  return { id: result.rows[0].id, contentHash }
}

async function seed(client) {
  const topic = await client.query(
    `insert into content.topics (slug, name, description, icon) values ('test-crypto', 'Test Crypto', 'A test topic.', 'T') returning id`,
  )
  const topicId = topic.rows[0].id
  const contributor = await client.query(
    `insert into content.contributors (username, name, bio, wallet_address, is_public, claim_token_hash)
     values ('test-maya', 'Test Maya', 'Test bio.', 'g1testwalletaddress', true, $1) returning id`,
    [claimTokenHash(CLAIM_TOKEN)],
  )
  const contributorId = contributor.rows[0].id
  const claimable = await client.query(
    `insert into content.contributors (username, name, is_public, claim_token_hash)
     values ('test-claimable', 'Test Claimable', true, $1) returning id`,
    [claimTokenHash(OTHER_CLAIM_TOKEN)],
  )
  const privateContributor = await client.query(
    `insert into content.contributors (username, name, is_public) values ('test-private', 'Test Private', false) returning id`,
  )
  const privateId = privateContributor.rows[0].id

  // Article one: two revisions, published.
  const article1 = await client.query(
    `insert into content.articles (slug, status) values ('test-article-one', 'published') returning id`,
  )
  const article1Id = article1.rows[0].id
  const rev1 = await insertRevision(client, { articleId: article1Id, number: 1, authorId: contributorId, topicId, snapshot: articleContent(1), summary: 'First publication' })
  const rev2 = await insertRevision(client, { articleId: article1Id, number: 2, authorId: contributorId, topicId, snapshot: { ...articleContent(1), content: articleContent(1).content + '\n\nRevision two addition.' }, summary: 'Expanded content', previousHash: rev1.contentHash })
  await client.query(`update content.articles set current_revision_id = $1, updated_at = now() where id = $2`, [rev2.id, article1Id])

  // Article two: hidden — must never appear publicly.
  const article2 = await client.query(
    `insert into content.articles (slug, status) values ('test-article-hidden', 'hidden') returning id`,
  )
  const article2Id = article2.rows[0].id
  const revHidden = await insertRevision(client, { articleId: article2Id, number: 1, authorId: contributorId, topicId, snapshot: articleContent(2), summary: 'Hidden draft' })
  await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revHidden.id, article2Id])

  // Article three: authored by the private contributor.
  const article3 = await client.query(
    `insert into content.articles (slug, status) values ('test-article-three', 'published') returning id`,
  )
  const article3Id = article3.rows[0].id
  const rev3 = await insertRevision(client, { articleId: article3Id, number: 1, authorId: privateId, topicId, snapshot: articleContent(3), summary: 'Private author article' })
  await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [rev3.id, article3Id])

  await client.query(
    `insert into content.activity_events (type, actor_id, article_id, revision_id, summary) values
       ('article-created', $1, $2, $3, 'Published test article one'),
       ('article-updated', $1, $2, $4, 'Updated test article one')`,
    [contributorId, article1Id, rev1.id, rev2.id],
  )

  await client.query(
    `insert into content.search_documents (resource_type, resource_id, title, body) values
       ('article', $1, $2, $3),
       ('article', $6, 'Test Article 2 Hidden', 'Secret hidden test content.'),
       ('topic', $4, 'Test Crypto', 'A test topic about cryptography.'),
       ('contributor', $5, 'Test Maya', 'Test bio for search.')`,
    [article1Id, articleContent(1).title, `${articleContent(1).summary} ${articleContent(1).content}`, topicId, contributorId, article2Id],
  )

  // Notifications require a real auth.users row.
  await ensureAuthUser(client, TEST_USER_ID, 'test@example.com')
  await client.query(
    `insert into content.notifications (recipient_address, title, body, target_url) values
       ($1, 'Welcome', 'Welcome to Decipedia.', '/dashboard'),
       ($1, 'Published', 'Your article was indexed.', null)`,
    [TEST_USER_ID],
  )

  return { topicId, contributorId, privateId, article1Id, article2Id, article3Id, rev1Id: rev1.id, rev2Id: rev2.id }
}

suite('content API (requires DECIPEDIA_TEST_DATABASE_URL)', () => {
  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    const client = await pool.connect()
    try {
      // Clean any leftovers from previous runs. Revisions are immutable, so
      // the protection trigger is disabled for teardown only.
      await client.query(`alter table content.article_revisions disable trigger article_revisions_immutable`)
      try {
        await client.query(`delete from content.notifications where recipient_address in ($1, $2)`, [TEST_USER_ID, OTHER_USER_ID])
        await client.query(`delete from content.search_documents where resource_id in (select id from content.articles where slug like 'test-%') or title like 'Test %'`)
        await client.query(`delete from content.activity_events where article_id in (select id from content.articles where slug like 'test-%')`)
        await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'test-%')`)
        await client.query(`delete from content.articles where slug like 'test-%'`)
        await client.query(`delete from content.contributors where username like 'test-%'`)
        await client.query(`delete from content.topics where slug like 'test-%'`)
      } finally {
        await client.query(`alter table content.article_revisions enable trigger article_revisions_immutable`)
      }
      await client.query('begin')
      seeded = await seed(client)
      await client.query('commit')
    } catch (error) {
      await client.query('rollback').catch(() => {})
      throw error
    } finally {
      client.release()
    }

    const verifyAccessToken = async (token) => {
      if (token !== 'test-token') throw new Error('bad token')
      return { userId: TEST_USER_ID, role: 'authenticated' }
    }
    apiServer = createApiServer({ verifyAccessToken, allowedOrigins: [], db: { query: (t, v) => pool.query(t, v) } })
    baseUrl = await listen(apiServer)
  })

  after(async () => {
    if (apiServer?.listening) await new Promise((resolve) => apiServer.close(resolve))
    if (pool) {
      const client = await pool.connect()
      try {
        await client.query(`alter table content.article_revisions disable trigger article_revisions_immutable`)
        try {
          await client.query(`delete from content.notifications where recipient_address in ($1, $2)`, [TEST_USER_ID, OTHER_USER_ID])
          await client.query(`delete from content.search_documents where title like 'Test %'`)
          await client.query(`delete from content.activity_events where article_id in (select id from content.articles where slug like 'test-%')`)
          await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'test-%')`)
          await client.query(`delete from content.articles where slug like 'test-%'`)
          await client.query(`delete from content.contributors where username like 'test-%'`)
          await client.query(`delete from content.topics where slug like 'test-%'`)
          await client.query(`delete from auth.users where id in ($1, $2)`, [TEST_USER_ID, OTHER_USER_ID])
        } finally {
          await client.query(`alter table content.article_revisions enable trigger article_revisions_immutable`)
        }
      } finally {
        client.release()
        await pool.end()
      }
    }
  })

  describe('articles', () => {
    it('lists published articles and hides hidden ones', async () => {
      const { status, body } = await json('/v1/articles?limit=50')
      assert.equal(status, 200)
      const slugs = body.items.map((item) => item.slug)
      assert.ok(slugs.includes('test-article-one'))
      assert.ok(slugs.includes('test-article-three'))
      assert.ok(!slugs.includes('test-article-hidden'))
      const one = body.items.find((item) => item.slug === 'test-article-one')
      assert.equal(one.title, 'Test Article 1')
      assert.equal(one.topic, 'Test Crypto')
      assert.equal(one.topicSlug, 'test-crypto')
      assert.equal(one.author, 'Test Maya')
      assert.equal(one.authorUsername, 'test-maya')
      assert.equal(one.revisions, 2)
      assert.equal(one.verificationStatus, 'unverified')
      assert.match(one.contentHash, /^[0-9a-f]{64}$/)
      assert.equal(typeof body.total, 'number')
    })

    it('returns full article detail', async () => {
      const { status, body } = await json('/v1/articles/test-article-one')
      assert.equal(status, 200)
      assert.equal(body.article.slug, 'test-article-one')
      assert.ok(body.article.content.includes('Revision two addition'))
      assert.deepEqual(body.article.references, ['https://example.com/reference'])
      assert.equal(body.article.revisions, 2)
    })

    it('returns 404 for unknown and hidden slugs', async () => {
      assert.equal((await json('/v1/articles/does-not-exist')).status, 404)
      assert.equal((await json('/v1/articles/test-article-hidden')).status, 404)
    })

    it('filters by topic, tag, and author', async () => {
      const byTopic = await json('/v1/articles?topic=test-crypto&limit=50')
      assert.ok(byTopic.body.items.every((item) => item.topicSlug === 'test-crypto'))
      const byTag = await json('/v1/articles?tag=alpha')
      assert.deepEqual(byTag.body.items.map((i) => i.slug), ['test-article-one'])
      const byAuthor = await json('/v1/articles?author=test-maya')
      assert.ok(byAuthor.body.items.some((i) => i.slug === 'test-article-one'))
      assert.ok(!byAuthor.body.items.some((i) => i.slug === 'test-article-three'))
    })

    it('supports all sort orders', async () => {
      for (const sort of ['updated', 'reading', 'revisions']) {
        const { status, body } = await json(`/v1/articles?sort=${sort}&limit=50`)
        assert.equal(status, 200, sort)
        assert.ok(body.items.length > 0)
      }
    })

    it('rejects invalid cursors and sorts', async () => {
      assert.equal((await json('/v1/articles?cursor=not-a-cursor')).status, 400)
      assert.equal((await json('/v1/articles?sort=bogus')).status, 400)
      assert.equal((await json('/v1/articles?limit=0')).status, 400)
    })

    it('paginates without duplicates', async () => {
      const seen = new Set()
      let cursor = null
      for (let page = 0; page < 10; page += 1) {
        const { status, body } = await json(`/v1/articles?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
        assert.equal(status, 200)
        for (const item of body.items) {
          assert.ok(!seen.has(item.id), `duplicate ${item.id}`)
          seen.add(item.id)
        }
        cursor = body.nextCursor
        if (!cursor) break
      }
      assert.ok(seen.size >= 2)
    })
  })

  describe('topics', () => {
    it('lists topics with real article counts', async () => {
      const { status, body } = await json('/v1/topics?q=Test&limit=50')
      assert.equal(status, 200)
      const topic = body.items.find((item) => item.slug === 'test-crypto')
      assert.ok(topic)
      assert.equal(topic.name, 'Test Crypto')
      assert.equal(topic.articleCount, 2) // article-one + article-three are published in this topic
    })

    it('returns topic detail with related topics', async () => {
      const { status, body } = await json('/v1/topics/test-crypto')
      assert.equal(status, 200)
      assert.equal(body.topic.slug, 'test-crypto')
      assert.ok(Array.isArray(body.relatedTopics))
    })

    it('lists articles inside a topic and 404s unknown topics', async () => {
      const { status, body } = await json('/v1/topics/test-crypto/articles?limit=50')
      assert.equal(status, 200)
      const slugs = body.items.map((item) => item.slug)
      assert.ok(slugs.includes('test-article-one'))
      assert.ok(!slugs.includes('test-article-hidden'))
      assert.equal((await json('/v1/topics/nope/articles')).status, 404)
      assert.equal((await json('/v1/topics/nope')).status, 404)
    })
  })

  describe('contributors', () => {
    it('lists only public contributors with computed stats', async () => {
      const { status, body } = await json('/v1/contributors?q=Test&limit=50')
      assert.equal(status, 200)
      const maya = body.items.find((item) => item.username === 'test-maya')
      assert.ok(maya)
      assert.equal(maya.name, 'Test Maya')
      // Stats count authored revisions regardless of article visibility:
      // article-one (2 revisions) + hidden article-two (1 revision) = 2 articles, 3 revisions.
      assert.equal(maya.articles, 2)
      assert.equal(maya.revisions, 3)
      assert.ok(!body.items.some((item) => item.username === 'test-private'))
    })

    it('returns a public profile with recent articles', async () => {
      const { status, body } = await json('/v1/contributors/test-maya')
      assert.equal(status, 200)
      assert.equal(body.contributor.username, 'test-maya')
      assert.ok(Array.isArray(body.recentArticles))
      assert.equal((await json('/v1/contributors/test-private')).status, 404)
      assert.equal((await json('/v1/contributors/missing')).status, 404)
    })

    it('lists contributor articles and activity', async () => {
      const articles = await json('/v1/contributors/test-maya/articles')
      assert.equal(articles.status, 200)
      assert.ok(articles.body.items.some((item) => item.slug === 'test-article-one'))
      const activity = await json('/v1/contributors/test-maya/activity')
      assert.equal(activity.status, 200)
      assert.ok(activity.body.items.length >= 1)
      assert.equal((await json('/v1/contributors/test-private/articles')).status, 404)
    })

    it('resolves contributors by wallet', async () => {
      const { status, body } = await json('/v1/contributors/by-wallet/g1testwalletaddress')
      assert.equal(status, 200)
      assert.equal(body.contributor.username, 'test-maya')
      assert.equal((await json('/v1/contributors/by-wallet/unknown-wallet')).status, 404)
    })
  })

  describe('search', () => {
    it('finds articles, topics, and contributors', async () => {
      const { status, body } = await json('/v1/search?q=test&type=all')
      assert.equal(status, 200)
      assert.equal(body.query, 'test')
      const types = new Set(body.items.map((item) => item.type))
      assert.ok(types.has('article'))
      assert.ok(types.has('topic'))
      assert.ok(types.has('contributor'))
    })

    it('filters by type and rejects bad queries', async () => {
      const articlesOnly = await json('/v1/search?q=test&type=articles')
      assert.ok(articlesOnly.body.items.every((item) => item.type === 'article'))
      assert.ok(articlesOnly.body.items.length > 0)
      const topicsOnly = await json('/v1/search?q=test&type=topics')
      assert.ok(topicsOnly.body.items.every((item) => item.type === 'topic'))
      assert.ok(topicsOnly.body.items.some((item) => item.topic.slug === 'test-crypto'))
      const contributorsOnly = await json('/v1/search?q=test&type=contributors')
      assert.ok(contributorsOnly.body.items.every((item) => item.type === 'contributor'))
      assert.ok(contributorsOnly.body.items.some((item) => item.contributor.username === 'test-maya'))
      assert.equal((await json('/v1/search?q=x')).status, 400)
      assert.equal((await json('/v1/search?q=test&type=bogus')).status, 400)
    })

    it('does not return hidden articles even when indexed', async () => {
      const { body } = await json('/v1/search?q=hidden')
      assert.ok(!body.items.some((item) => item.type === 'article' && item.article.slug === 'test-article-hidden'))
    })
  })

  describe('revisions', () => {
    it('lists revision history newest first', async () => {
      const { status, body } = await json('/v1/articles/test-article-one/revisions')
      assert.equal(status, 200)
      assert.equal(body.items.length, 2)
      assert.equal(body.items[0].number, 2)
      assert.equal(body.items[1].number, 1)
      assert.equal(body.items[0].articleSlug, 'test-article-one')
    })

    it('returns a full historical snapshot', async () => {
      const { body: list } = await json('/v1/articles/test-article-one/revisions')
      const old = list.items.find((item) => item.number === 1)
      const { status, body } = await json(`/v1/articles/test-article-one/revisions/${old.id}`)
      assert.equal(status, 200)
      assert.equal(body.revision.number, 1)
      assert.ok(!body.revision.snapshot.content.includes('Revision two addition'))
      assert.equal(body.revision.verificationStatus, 'unverified')
      assert.match(body.revision.contentHash, /^[0-9a-f]{64}$/)
    })

    it('compares two revisions and rejects invalid comparisons', async () => {
      const { body: list } = await json('/v1/articles/test-article-one/revisions')
      const [rev2, rev1] = list.items
      const { status, body } = await json(`/v1/articles/test-article-one/revisions/compare?fromRevisionId=${rev1.id}&toRevisionId=${rev2.id}`)
      assert.equal(status, 200)
      assert.ok(body.before.snapshot.content.includes('Revision two addition') === false)
      assert.ok(body.after.snapshot.content.includes('Revision two addition'))
      assert.equal((await json(`/v1/articles/test-article-one/revisions/compare?fromRevisionId=${rev1.id}&toRevisionId=${rev1.id}`)).status, 400)
      const other = await json('/v1/articles/test-article-three/revisions')
      assert.equal((await json(`/v1/articles/test-article-one/revisions/compare?fromRevisionId=${rev1.id}&toRevisionId=${other.body.items[0].id}`)).status, 404)
    })

    it('enforces revision immutability at the database level', async () => {
      const client = await pool.connect()
      try {
        // Content columns can never be updated.
        await assert.rejects(
          client.query(`update content.article_revisions set title = 'tampered' where id = $1`, [seeded.rev1Id]),
          /immutable/,
        )
        await assert.rejects(
          client.query(`update content.article_revisions set content = 'tampered' where id = $1`, [seeded.rev1Id]),
          /immutable/,
        )
        // Rows can never be deleted.
        await assert.rejects(
          client.query(`delete from content.article_revisions where id = $1`, [seeded.rev1Id]),
          /immutable/,
        )
        // Inserting a new revision still succeeds.
        const { rows } = await client.query(
          `insert into content.article_revisions
             (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, verification_status)
           select article_id, 3, author_id, title, summary, topic_id, tags, content, reference_urls, 'immutability probe', content_hash, 'unverified'
             from content.article_revisions where id = $1
           returning id`,
          [seeded.rev1Id],
        )
        assert.ok(rows[0].id)
        // Only the verification columns may change (trusted indexer path).
        await client.query(
          `update content.article_revisions set verification_status = 'verified', transaction_hash = 'g1probe' where id = $1`,
          [rows[0].id],
        )
      } finally {
        // Remove the probe revision; the trigger blocks normal deletes.
        await client.query(`alter table content.article_revisions disable trigger article_revisions_immutable`)
        try {
          await client.query(
            `delete from content.article_revisions where revision_summary = 'immutability probe'`,
          )
        } finally {
          await client.query(`alter table content.article_revisions enable trigger article_revisions_immutable`)
        }
        client.release()
      }
    })
  })

  describe('activity and contributions', () => {
    it('lists public activity with filters', async () => {
      const { status, body } = await json('/v1/activity?limit=50')
      assert.equal(status, 200)
      assert.ok(body.items.some((item) => item.articleSlug === 'test-article-one' && item.type === 'article-created'))
      const filtered = await json('/v1/activity?type=article-updated&actor=test-maya')
      assert.ok(filtered.body.items.every((item) => item.type === 'article-updated'))
      assert.ok(filtered.body.items.every((item) => item.actorUsername === 'test-maya'))
      assert.ok(filtered.body.items.length >= 1)
      const byActor = await json('/v1/activity?actor=test-maya&limit=50')
      assert.ok(byActor.body.items.length >= 1)
      assert.ok(byActor.body.items.every((item) => item.actorUsername === 'test-maya'))
      const otherActor = await json('/v1/activity?actor=nobody-matches')
      assert.equal(otherActor.body.items.length, 0)
      const bySlug = await json('/v1/activity?articleSlug=test-article-one')
      assert.ok(bySlug.body.items.every((item) => item.articleSlug === 'test-article-one'))
      assert.equal((await json('/v1/activity?type=bogus')).status, 400)
    })

    it('scopes /v1/me/contributions to the authenticated user', async () => {
      // The test contributor has no owner_address link, so contributions are empty.
      const { status, body } = await json('/v1/me/contributions', { headers: { Authorization: 'Bearer test-token' } })
      assert.equal(status, 200)
      assert.deepEqual(body.items, [])
      // No token → 401.
      const anon = await fetch(`${baseUrl}/v1/me/contributions`)
      assert.equal(anon.status, 401)
    })
  })

  describe('notifications', () => {
    it('lists, filters, and updates read state for the owner only', async () => {
      const { status, body } = await json('/v1/me/notifications?limit=50', { headers: { Authorization: 'Bearer test-token' } })
      assert.equal(status, 200)
      assert.equal(body.items.length, 2)
      const unread = await json('/v1/me/notifications?unreadOnly=true', { headers: { Authorization: 'Bearer test-token' } })
      assert.equal(unread.body.items.length, 2)

      const target = body.items[0]
      const patched = await json(`/v1/me/notifications/${target.id}`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ read: true }),
      })
      assert.equal(patched.status, 200)
      assert.ok(patched.body.notification.readAt)

      const after = await json('/v1/me/notifications?unreadOnly=true', { headers: { Authorization: 'Bearer test-token' } })
      assert.equal(after.body.items.length, 1)

      const all = await json('/v1/me/notifications/read-all', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-token' },
      })
      assert.equal(all.status, 200)
      assert.equal(all.body.updatedCount, 1)

      // A different user cannot see or mutate these notifications.
      const otherClient = await pool.connect()
      try {
        await ensureAuthUser(otherClient, OTHER_USER_ID, 'other@example.com')
      } finally {
        otherClient.release()
      }
      const otherServer = createApiServer({
        verifyAccessToken: async () => ({ userId: OTHER_USER_ID, role: 'authenticated' }),
        allowedOrigins: [],
        db: { query: (t, v) => pool.query(t, v) },
      })
      const otherUrl = await listen(otherServer)
      try {
        const authHeaders = { Authorization: 'Bearer other-token' }
        const otherList = await fetch(`${otherUrl}/v1/me/notifications`, { headers: authHeaders })
        assert.deepEqual((await otherList.json()).items, [])
        const steal = await fetch(`${otherUrl}/v1/me/notifications/${target.id}`, {
          method: 'PATCH',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ read: false }),
        })
        assert.equal(steal.status, 404)
      } finally {
        await new Promise((resolve) => otherServer.close(resolve))
      }
    })
  })

  describe('contributor linking', () => {
    const auth = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }

    it('rejects invalid claim tokens and unknown contributors', async () => {
      const badToken = await json('/v1/me/contributor-link', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ username: 'test-maya', claimToken: 'wrong-token-value-0000' }),
      })
      assert.equal(badToken.status, 403)
      const unknown = await json('/v1/me/contributor-link', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ username: 'nobody-here', claimToken: CLAIM_TOKEN }),
      })
      assert.equal(unknown.status, 404)
      const noToken = await json('/v1/me/contributor-link', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ username: 'test-maya' }),
      })
      assert.equal(noToken.status, 400)
    })

    it('links the contributor to the authenticated account and exposes contributions', async () => {
      const linked = await json('/v1/me/contributor-link', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ username: 'test-maya', claimToken: CLAIM_TOKEN }),
      })
      assert.equal(linked.status, 200)
      assert.equal(linked.body.contributor.username, 'test-maya')

      // /v1/me now resolves the linked contributor identity.
      const me = await json('/v1/me', { headers: { Authorization: 'Bearer test-token' } })
      assert.equal(me.body.user.username, 'test-maya')

      // The linked user sees their real contribution history.
      const contributions = await json('/v1/me/contributions', { headers: { Authorization: 'Bearer test-token' } })
      assert.equal(contributions.status, 200)
      assert.ok(contributions.body.items.length >= 1)
      assert.ok(contributions.body.items.every((item) => item.articleSlug === 'test-article-one'))
    })

    it('is idempotent for the owner and refuses takeover by other accounts', async () => {
      const again = await json('/v1/me/contributor-link', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ username: 'test-maya', claimToken: CLAIM_TOKEN }),
      })
      assert.equal(again.status, 200)

      const setupClient = await pool.connect()
      try {
        await ensureAuthUser(setupClient, OTHER_USER_ID, 'other@example.com')
      } finally {
        setupClient.release()
      }
      const otherServer = createApiServer({
        verifyAccessToken: async () => ({ userId: OTHER_USER_ID, role: 'authenticated' }),
        allowedOrigins: [],
        db: { query: (t, v) => pool.query(t, v) },
      })
      const otherUrl = await listen(otherServer)
      try {
        const otherHeaders = { Authorization: 'Bearer other-token', 'Content-Type': 'application/json' }
        // Another account cannot claim an already-linked profile, even with the token.
        const steal = await fetch(`${otherUrl}/v1/me/contributor-link`, {
          method: 'POST',
          headers: otherHeaders,
          body: JSON.stringify({ username: 'test-maya', claimToken: CLAIM_TOKEN }),
        })
        assert.equal(steal.status, 409)

        // A different unclaimed profile can be linked by the other account.
        const own = await fetch(`${otherUrl}/v1/me/contributor-link`, {
          method: 'POST',
          headers: otherHeaders,
          body: JSON.stringify({ username: 'test-claimable', claimToken: OTHER_CLAIM_TOKEN }),
        })
        assert.equal(own.status, 200)
        assert.equal((await own.json()).contributor.username, 'test-claimable')
      } finally {
        await new Promise((resolve) => otherServer.close(resolve))
      }
    })
  })

  describe('publication indexing pipeline', () => {
    it('publishes an unverified revision, then records chain confirmation with event and notification', async () => {
      const client = await pool.connect()
      try {
        await client.query('begin')
        const published = await publishArticleRevision(client, {
          slug: 'test-indexed-probe',
          title: 'Test Indexed Probe',
          summary: 'Probe summary for the indexing pipeline.',
          topicId: seeded.topicId,
          topicName: 'Test Crypto',
          tags: ['probe'],
          content: '# Test Indexed Probe\n\nIndexed probe content body.',
          references: [],
          authorId: seeded.contributorId,
          revisionSummary: 'Probe revision',
        })
        assert.ok(published.created)
        assert.equal(published.revisionNumber, 1)

        const unverified = await client.query(
          `select verification_status, transaction_hash from content.article_revisions where id = $1`,
          [published.revisionId],
        )
        assert.equal(unverified.rows[0].verification_status, 'unverified')
        assert.equal(unverified.rows[0].transaction_hash, null)

        const confirmed = await recordChainConfirmation(client, {
          revisionId: published.revisionId,
          transactionHash: 'g1indexerprobe',
        })
        assert.equal(confirmed.verificationStatus, 'verified')

        const verified = await client.query(
          `select verification_status, transaction_hash from content.article_revisions where id = $1`,
          [published.revisionId],
        )
        assert.equal(verified.rows[0].verification_status, 'verified')
        assert.equal(verified.rows[0].transaction_hash, 'g1indexerprobe')

        const events = await client.query(
          `select type, verification_status from content.activity_events where article_id = $1 order by created_at`,
          [published.articleId],
        )
        assert.deepEqual(events.rows.map((row) => row.type), ['article-created', 'revision-published'])
        assert.equal(events.rows[1].verification_status, 'verified')

        // test-maya was linked to TEST_USER_ID by the contributor-linking suite.
        const note = await client.query(
          `select title from content.notifications where source_event_id = $1`,
          [confirmed.eventId],
        )
        assert.equal(note.rows[0]?.title, 'Article verified')

        const searchDoc = await client.query(
          `select 1 from content.search_documents where resource_type = 'article' and resource_id = $1`,
          [published.articleId],
        )
        assert.equal(searchDoc.rows.length, 1)

        await client.query('commit')
      } catch (error) {
        await client.query('rollback').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    })

    it('is idempotent when the indexer retries a confirmation', async () => {
      const client = await pool.connect()
      try {
        await client.query('begin')
        const published = await publishArticleRevision(client, {
          slug: 'test-indexed-idempotent',
          title: 'Test Idempotent Probe',
          summary: 'Idempotency probe summary.',
          topicId: seeded.topicId,
          topicName: 'Test Crypto',
          tags: ['probe'],
          content: '# Test Idempotent Probe\n\nIdempotent probe content body.',
          references: [],
          authorId: seeded.contributorId,
          revisionSummary: 'Idempotency probe revision',
        })

        const first = await recordChainConfirmation(client, {
          revisionId: published.revisionId,
          transactionHash: 'g1idempotentprobe',
        })
        const second = await recordChainConfirmation(client, {
          revisionId: published.revisionId,
          transactionHash: 'g1idempotentprobe',
        })
        assert.equal(second.alreadyConfirmed, true)
        assert.equal(second.eventId, first.eventId)

        const events = await client.query(
          `select id from content.activity_events
            where revision_id = $1 and type = 'revision-published'`,
          [published.revisionId],
        )
        assert.equal(events.rows.length, 1)

        const notes = await client.query(
          `select id from content.notifications where source_event_id = $1`,
          [first.eventId],
        )
        assert.equal(notes.rows.length, 1)

        const revision = await client.query(
          `select verification_status, transaction_hash from content.article_revisions where id = $1`,
          [published.revisionId],
        )
        assert.equal(revision.rows[0].verification_status, 'verified')
        assert.equal(revision.rows[0].transaction_hash, 'g1idempotentprobe')

        await client.query('commit')
      } catch (error) {
        await client.query('rollback').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    })
  })
})
