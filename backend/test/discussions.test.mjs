import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { createApiServer } from '../src/app.mjs'
import { hashArticleContent } from '../src/content-hash.mjs'

// Integration tests require a real PostgreSQL database with the content
// schema applied. Set DECIPEDIA_TEST_DATABASE_URL (or DATABASE_URL) to run
// them; otherwise the suite is skipped.
const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL || process.env.DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

const AUTHOR = 'disc-author-wallet'
const COMMENTER = 'disc-commenter-wallet'
const REPORTER = 'disc-reporter-wallet'
const MODERATOR = 'disc-moderator-wallet'
const NOBODY = 'disc-nobody-wallet'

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
  ['commenter-token', COMMENTER],
  ['reporter-token', REPORTER],
  ['moderator-token', MODERATOR],
  ['nobody-token', NOBODY],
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

suite('article discussions and moderation API (requires DECIPEDIA_TEST_DATABASE_URL)', () => {
  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    const client = await pool.connect()
    try {
      await cleanup(client)
      const topic = await client.query(
        `insert into content.topics (slug, name) values ('disc-topic', 'Discussion Topic') returning id`,
      )
      const mkContributor = async (username, owner) => {
        const result = await client.query(
          `insert into content.contributors (username, name, owner_address, wallet_address, is_public)
           values ($1, $2, $3, $3, true) returning id`,
          [username, username, owner],
        )
        return result.rows[0].id
      }
      const authorId = await mkContributor('disc-author', AUTHOR)
      await mkContributor('disc-commenter', COMMENTER)
      await mkContributor('disc-reporter', REPORTER)
      await mkContributor('disc-moderator', MODERATOR)
      await mkContributor('disc-nobody', NOBODY)
      await client.query(
        `insert into content.moderators (owner_address) values ($1)`, [MODERATOR],
      )

      const article = await client.query(
        `insert into content.articles (slug, status) values ('disc-article', 'published') returning id`,
      )
      const articleId = article.rows[0].id
      const snapshot = {
        title: 'Discussion Article', summary: 'Talk.', topic: 'Discussion Topic',
        tags: [], content: '# Discussion\n\nBody.', references: [],
      }
      const revision = await client.query(
        `insert into content.article_revisions
           (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, verification_status)
         values ($1, 1, $2, $3, $4, $5, '{}', $6, '{}', 'initial', $7, 'unverified')
         returning id`,
        [articleId, authorId, snapshot.title, snapshot.summary, topic.rows[0].id, snapshot.content, hashArticleContent(snapshot)],
      )
      await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, articleId])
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
        await cleanup(client)
      } finally {
        client.release()
        await pool.end()
      }
    }
  })

  it('creates, lists, replies to, and deletes discussions', async () => {
    const created = await json('/v1/me/articles/disc-article/discussions', {
      method: 'POST', token: 'author-token', body: { body: 'First comment on the article.' },
    })
    assert.equal(created.status, 201)
    const discussionId = created.body.discussion.id

    const reply = await json('/v1/me/articles/disc-article/discussions', {
      method: 'POST', token: 'commenter-token',
      body: { body: 'A reply to the first comment.', parentId: discussionId },
    })
    assert.equal(reply.status, 201)
    assert.equal(reply.body.discussion.parentId, discussionId)

    const list = await json('/v1/articles/disc-article/discussions')
    assert.equal(list.status, 200)
    assert.equal(list.body.items.length, 2)

    // The article author was notified about the reply (parent author and
    // article author are the same wallet, so the reply notice wins).
    const notices = await json('/v1/me/notifications?limit=50', { token: 'author-token' })
    assert.ok(notices.body.items.some((item) => item.title === 'Someone replied to your comment'))

    // A different user cannot delete someone else's comment.
    const forbiddenDelete = await json(`/v1/me/discussions/${discussionId}`, { method: 'DELETE', token: 'nobody-token' })
    assert.equal(forbiddenDelete.status, 404)

    const own = await json(`/v1/me/discussions/${reply.body.discussion.id}`, { method: 'DELETE', token: 'commenter-token' })
    assert.equal(own.status, 200)
    assert.equal(own.body.deleted, true)

    const afterDelete = await json('/v1/articles/disc-article/discussions')
    const deleted = afterDelete.body.items.find((item) => item.id === reply.body.discussion.id)
    assert.equal(deleted.status, 'deleted')
    assert.equal(deleted.body, '[deleted]')
  })

  it('enforces moderator authorization on the report inbox and actions', async () => {
    const list = await json('/v1/articles/disc-article/discussions')
    const target = list.body.items.find((item) => item.status === 'visible')
    assert.ok(target)

    const report = await json(`/v1/me/discussions/${target.id}/reports`, {
      method: 'POST', token: 'reporter-token',
      body: { reason: 'spam', details: 'Looks like spam.' },
    })
    assert.equal(report.status, 201)
    const reportId = report.body.report.id

    // Non-moderators cannot read the inbox or act on discussions/reports.
    assert.equal((await json('/v1/me/moderation/reports', { token: 'nobody-token' })).status, 403)
    assert.equal((await json('/v1/me/moderation/reports', { token: 'commenter-token' })).status, 403)
    assert.equal((await json(`/v1/me/discussions/${target.id}/moderation`, {
      method: 'POST', token: 'nobody-token', body: { action: 'hide' },
    })).status, 403)
    assert.equal((await json(`/v1/me/discussion-reports/${reportId}/resolve`, {
      method: 'POST', token: 'nobody-token', body: {},
    })).status, 403)

    // The moderator sees the open report.
    const inbox = await json('/v1/me/moderation/reports', { token: 'moderator-token' })
    assert.equal(inbox.status, 200)
    const entry = inbox.body.items.find((item) => item.id === reportId)
    assert.ok(entry, 'expected the new report in the moderator inbox')
    assert.equal(entry.articleSlug, 'disc-article')
    assert.equal(entry.reason, 'spam')
    assert.equal(entry.status, 'open')

    // Hide the discussion: it disappears from the public list.
    const hide = await json(`/v1/me/discussions/${target.id}/moderation`, {
      method: 'POST', token: 'moderator-token', body: { action: 'hide', reportId },
    })
    assert.equal(hide.status, 200)
    assert.equal(hide.body.discussion.status, 'hidden')
    const publicList = await json('/v1/articles/disc-article/discussions')
    assert.ok(!publicList.body.items.some((item) => item.id === target.id))

    // Restore it.
    const restore = await json(`/v1/me/discussions/${target.id}/moderation`, {
      method: 'POST', token: 'moderator-token', body: { action: 'restore' },
    })
    assert.equal(restore.status, 200)
    const restored = await json('/v1/articles/disc-article/discussions')
    assert.ok(restored.body.items.some((item) => item.id === target.id && item.status === 'visible'))

    // Resolve the report; moderator identity and note are recorded.
    const resolve = await json(`/v1/me/discussion-reports/${reportId}/resolve`, {
      method: 'POST', token: 'moderator-token', body: { note: 'Confirmed spam.' },
    })
    assert.equal(resolve.status, 200)
    assert.equal(resolve.body.report.status, 'resolved')
    assert.equal(resolve.body.report.resolvedBy, MODERATOR)

    const decided = await pool.query(
      `select status, resolved_by_address, resolution_note from content.discussion_reports where id = $1::uuid`,
      [reportId],
    )
    assert.equal(decided.rows[0].status, 'resolved')
    assert.equal(decided.rows[0].resolved_by_address, MODERATOR)
    assert.equal(decided.rows[0].resolution_note, 'Confirmed spam.')

    // Decided reports cannot be decided again; dismiss works on a fresh one.
    assert.equal((await json(`/v1/me/discussion-reports/${reportId}/dismiss`, {
      method: 'POST', token: 'moderator-token', body: {},
    })).status, 409)

    const second = await json(`/v1/me/discussions/${target.id}/reports`, {
      method: 'POST', token: 'reporter-token', body: { reason: 'off_topic' },
    })
    const dismiss = await json(`/v1/me/discussion-reports/${second.body.report.id}/dismiss`, {
      method: 'POST', token: 'moderator-token', body: {},
    })
    assert.equal(dismiss.status, 200)
    assert.equal(dismiss.body.report.status, 'dismissed')

    // The moderation log records hide/restore with the moderator identity.
    const actions = await pool.query(
      `select action, actor_address from content.discussion_moderation_actions
        where discussion_id = $1::uuid order by created_at`,
      [target.id],
    )
    assert.deepEqual(actions.rows.map((row) => row.action), ['hidden', 'restored'])
    assert.ok(actions.rows.every((row) => row.actor_address === MODERATOR))
  })

  it('moderates atomically under concurrent attempts and validates reports up front', async () => {
    const created = await json('/v1/me/articles/disc-article/discussions', {
      method: 'POST', token: 'commenter-token', body: { body: 'Concurrency check comment.' },
    })
    assert.equal(created.status, 201)
    const discussionId = created.body.discussion.id

    // An unknown or malformed reportId is rejected before any mutation.
    const badReport = await json(`/v1/me/discussions/${discussionId}/moderation`, {
      method: 'POST', token: 'moderator-token',
      body: { action: 'hide', reportId: '33333333-3333-4333-8333-333333333333' },
    })
    assert.equal(badReport.status, 404)
    const stillVisible = await json('/v1/articles/disc-article/discussions')
    assert.ok(stillVisible.body.items.some((item) => item.id === discussionId && item.status === 'visible'))

    // Two moderators racing to hide the same comment: exactly one wins, the
    // loser gets 409, and exactly one audit row is written.
    const [first, second] = await Promise.all([
      json(`/v1/me/discussions/${discussionId}/moderation`, {
        method: 'POST', token: 'moderator-token', body: { action: 'hide' },
      }),
      json(`/v1/me/discussions/${discussionId}/moderation`, {
        method: 'POST', token: 'moderator-token', body: { action: 'hide' },
      }),
    ])
    const statuses = [first.status, second.status].sort()
    assert.deepEqual(statuses, [200, 409])

    const state = await pool.query(
      `select d.status, (select count(*)::int from content.discussion_moderation_actions a where a.discussion_id = d.id) as audits
         from content.article_discussions d where d.id = $1::uuid`,
      [discussionId],
    )
    assert.equal(state.rows[0].status, 'hidden')
    assert.equal(state.rows[0].audits, 1)
  })
})

async function cleanup(client) {
  await client.query(`delete from content.discussion_moderation_actions where discussion_id in (select id from content.article_discussions where article_id in (select id from content.articles where slug like 'disc-%'))`)
  await client.query(`delete from content.discussion_reports where discussion_id in (select id from content.article_discussions where article_id in (select id from content.articles where slug like 'disc-%'))`)
  await client.query(`delete from content.article_discussions where article_id in (select id from content.articles where slug like 'disc-%')`)
  await client.query(`set session_replication_role = 'replica'`)
  try {
    await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'disc-%')`)
  } finally {
    await client.query(`set session_replication_role = 'origin'`)
  }
  await client.query(`delete from content.articles where slug like 'disc-%'`)
  await client.query(`delete from content.moderators where owner_address like 'disc-%'`)
  await client.query(`delete from content.notifications where recipient_address like 'disc-%'`)
  await client.query(`delete from content.account_preferences where owner_address like 'disc-%'`)
  await client.query(`delete from content.contributors where username like 'disc-%'`)
  await client.query(`delete from content.topics where slug like 'disc-%'`)
}
