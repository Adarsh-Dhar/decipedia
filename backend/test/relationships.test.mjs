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

const AUTHOR_A = 'rel-author-a-wallet'
const AUTHOR_B = 'rel-author-b-wallet'
const AUTHOR_C = 'rel-author-c-wallet'
const PROPOSER = 'rel-proposer-wallet'
const OUTSIDER = 'rel-outsider-wallet'
const NOBODY = 'rel-nobody-wallet'

let pool
let apiServer
let baseUrl
let seeded = {}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return `http://127.0.0.1:${server.address().port}`
}

const tokens = new Map([
  ['author-a-token', AUTHOR_A],
  ['author-b-token', AUTHOR_B],
  ['author-c-token', AUTHOR_C],
  ['proposer-token', PROPOSER],
  ['outsider-token', OUTSIDER],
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

suite('article relationships and knowledge graph (requires DECIPEDIA_TEST_DATABASE_URL)', () => {
  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    const client = await pool.connect()
    try {
      await cleanup(client)
      const topic = await client.query(
        `insert into content.topics (slug, name) values ('rel-topic', 'Relation Topic') returning id`,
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
      const authorA = await mkContributor('rel-author-a', AUTHOR_A)
      const authorB = await mkContributor('rel-author-b', AUTHOR_B)
      const authorC = await mkContributor('rel-author-c', AUTHOR_C)
      await mkContributor('rel-proposer', PROPOSER)
      await mkContributor('rel-outsider', OUTSIDER)

      const mkArticle = async (slug, authorId) => {
        const article = await client.query(
          `insert into content.articles (slug, status) values ($1, 'published') returning id`,
          [slug],
        )
        const snapshot = {
          title: `Relation ${slug}`, summary: 'Related.', topic: 'Relation Topic',
          tags: [], content: `# ${slug}\n\nBody.`, references: [],
        }
        const revision = await client.query(
          `insert into content.article_revisions
             (article_id, revision_number, author_id, title, summary, topic_id, tags, content, reference_urls, revision_summary, content_hash, verification_status)
           values ($1, 1, $2, $3, $4, $5, '{}', $6, '{}', 'initial', $7, 'unverified')
           returning id`,
          [article.rows[0].id, authorId, snapshot.title, snapshot.summary, topicId, snapshot.content, hashArticleContent(snapshot)],
        )
        await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, article.rows[0].id])
        return article.rows[0].id
      }
      seeded.articleA = await mkArticle('rel-a', authorA)
      seeded.articleB = await mkArticle('rel-b', authorB)
      seeded.articleC = await mkArticle('rel-c', authorC)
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

  it('proposes, decides, and traverses relationships', async () => {
    // Proposals require a linked contributor profile.
    assert.equal((await json('/v1/me/articles/rel-a/relations', {
      method: 'POST', token: 'nobody-token', body: { targetSlug: 'rel-b', relationType: 'related' },
    })).status, 400)

    const proposed = await json('/v1/me/articles/rel-a/relations', {
      method: 'POST', token: 'proposer-token', body: { targetSlug: 'rel-b', relationType: 'related' },
    })
    assert.equal(proposed.status, 201)
    assert.equal(proposed.body.relation.status, 'proposed')
    const relationId = proposed.body.relation.id

    // Duplicate live proposals are rejected.
    assert.equal((await json('/v1/me/articles/rel-a/relations', {
      method: 'POST', token: 'proposer-token', body: { targetSlug: 'rel-b', relationType: 'related' },
    })).status, 409)

    // Proposed relations are not public edges yet.
    const before = await json('/v1/articles/rel-a/relations')
    assert.equal(before.body.items.length, 0)

    // Only an author of a connected article may decide.
    assert.equal((await json(`/v1/me/relations/${relationId}`, {
      method: 'PATCH', token: 'outsider-token', body: { status: 'accepted' },
    })).status, 403)
    assert.equal((await json(`/v1/me/relations/${relationId}`, {
      method: 'PATCH', token: 'proposer-token', body: { status: 'accepted' },
    })).status, 403)

    const accepted = await json(`/v1/me/relations/${relationId}`, {
      method: 'PATCH', token: 'author-b-token', body: { status: 'accepted' },
    })
    assert.equal(accepted.status, 200)
    assert.equal(accepted.body.relation.status, 'accepted')

    // Decided relations cannot be re-decided.
    assert.equal((await json(`/v1/me/relations/${relationId}`, {
      method: 'PATCH', token: 'author-a-token', body: { status: 'rejected' },
    })).status, 409)

    const after = await json('/v1/articles/rel-a/relations')
    assert.equal(after.body.items.length, 1)
    assert.equal(after.body.items[0].targetSlug, 'rel-b')

    // Build a second accepted edge b -> c for traversal depth checks.
    const second = await json('/v1/me/articles/rel-b/relations', {
      method: 'POST', token: 'proposer-token', body: { targetSlug: 'rel-c', relationType: 'builds_on' },
    })
    assert.equal(second.status, 201)
    const secondDecision = await json(`/v1/me/relations/${second.body.relation.id}`, {
      method: 'PATCH', token: 'author-c-token', body: { status: 'accepted' },
    })
    assert.equal(secondDecision.status, 200)

    // Rejected proposals stay out of the graph.
    const rejected = await json('/v1/me/articles/rel-c/relations', {
      method: 'POST', token: 'proposer-token', body: { targetSlug: 'rel-a', relationType: 'contradicts' },
    })
    assert.equal(rejected.status, 201)
    await json(`/v1/me/relations/${rejected.body.relation.id}`, {
      method: 'PATCH', token: 'author-a-token', body: { status: 'rejected' },
    })

    const depth1 = await json('/v1/knowledge-graph?article=rel-a&depth=1')
    assert.equal(depth1.status, 200)
    assert.equal(depth1.body.center.slug, 'rel-a')
    const depth1Slugs = depth1.body.nodes.map((node) => node.slug).sort()
    assert.deepEqual(depth1Slugs, ['rel-a', 'rel-b'])
    assert.equal(depth1.body.edges.length, 1)

    const depth2 = await json('/v1/knowledge-graph?article=rel-a&depth=2')
    const depth2Slugs = depth2.body.nodes.map((node) => node.slug).sort()
    assert.deepEqual(depth2Slugs, ['rel-a', 'rel-b', 'rel-c'])
    assert.equal(depth2.body.edges.length, 2)
    // The rejected c -> a edge must not appear.
    assert.ok(depth2.body.edges.every((edge) => edge.relationType !== 'contradicts'))
  })
})

async function cleanup(client) {
  await client.query(`delete from content.article_relations where source_article_id in (select id from content.articles where slug like 'rel-%') or target_article_id in (select id from content.articles where slug like 'rel-%')`)
  await client.query(`set session_replication_role = 'replica'`)
  try {
    await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'rel-%')`)
  } finally {
    await client.query(`set session_replication_role = 'origin'`)
  }
  await client.query(`delete from content.articles where slug like 'rel-%'`)
  await client.query(`delete from content.contributors where username like 'rel-%'`)
  await client.query(`delete from content.topics where slug like 'rel-%'`)
}
