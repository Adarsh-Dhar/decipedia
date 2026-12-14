import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { createCommunityService } from '../src/services/community-service.mjs'
import { createLearningPathService } from '../src/services/learning-path-service.mjs'
import { createGovernanceService } from '../src/services/governance-service.mjs'
import { hashArticleContent } from '../src/content-hash.mjs'

// Integration tests against a real PostgreSQL database with all migrations
// applied. They exercise the actual SQL — including the (path_id, position)
// primary key that makes naive learning-path reordering fail — which the
// in-memory fake in roadmap-features.test.mjs cannot. Only
// DECIPEDIA_TEST_DATABASE_URL enables them (never DATABASE_URL), so they can
// not run against a development or production database by accident.
const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

const OWNER = 'g1roadmapdbowner'
const OTHER = 'g1roadmapdbother'
const THIRD = 'g1roadmapdbthird'

let pool
let db
let communities
let paths
let governance
let seeded

async function withTransaction(callback) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await callback(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

async function mkContributor(client, username, ownerAddress) {
  const result = await client.query(
    `insert into content.contributors (username, name, owner_address, wallet_address, is_public)
     values ($1, $1, $2, $2, true) returning id`,
    [username, ownerAddress],
  )
  return result.rows[0].id
}

async function mkArticle(client, slug, authorId) {
  const article = await client.query(
    `insert into content.articles (slug, status) values ($1, 'published') returning id`,
    [slug],
  )
  const articleId = article.rows[0].id
  const snapshot = {
    title: `Roadmap DB ${slug}`,
    summary: `Seeded article ${slug}.`,
    topic: null,
    tags: [],
    content: `# ${slug}\n\nBody.`,
    references: [],
  }
  const revision = await client.query(
    `insert into content.article_revisions
       (article_id, revision_number, author_id, title, summary, tags, content, reference_urls, revision_summary, content_hash, verification_status)
     values ($1, 1, $2, $3, $4, '{}', $5, '{}', 'seed', $6, 'unverified')
     returning id`,
    [articleId, authorId, snapshot.title, snapshot.summary, snapshot.content, hashArticleContent(snapshot)],
  )
  await client.query(`update content.articles set current_revision_id = $1 where id = $2`, [revision.rows[0].id, articleId])
  return articleId
}

suite('roadmap features against PostgreSQL', () => {
  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    db = { query: (text, values) => pool.query(text, values), withTransaction }
    communities = createCommunityService(db)
    paths = createLearningPathService(db)
    governance = createGovernanceService(db)

    const client = await pool.connect()
    try {
      await client.query(`set session_replication_role = 'replica'`)
      try {
        await client.query(`delete from content.community_articles where community_id in (select id from content.communities where slug like 'roadmapdb-%')`)
        await client.query(`delete from content.community_members where community_id in (select id from content.communities where slug like 'roadmapdb-%')`)
        await client.query(`delete from content.communities where slug like 'roadmapdb-%'`)
        await client.query(`delete from content.learning_path_items where path_id in (select id from content.learning_paths where slug like 'roadmapdb-%')`)
        await client.query(`delete from content.account_path_progress where path_id in (select id from content.learning_paths where slug like 'roadmapdb-%')`)
        await client.query(`delete from content.learning_paths where slug like 'roadmapdb-%'`)
        await client.query(`delete from content.governance_votes where proposal_id in (select id from content.governance_proposals where title like 'RoadmapDB %')`)
        await client.query(`delete from content.governance_proposals where title like 'RoadmapDB %'`)
        await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'roadmapdb-%')`)
        await client.query(`delete from content.articles where slug like 'roadmapdb-%'`)
        await client.query(`delete from content.contributors where username like 'roadmapdb-%'`)
      } finally {
        await client.query(`set session_replication_role = 'origin'`)
      }

      const ownerId = await mkContributor(client, 'roadmapdb-owner', OWNER)
      const otherId = await mkContributor(client, 'roadmapdb-other', OTHER)
      await mkContributor(client, 'roadmapdb-third', THIRD)
      const articleIds = []
      for (const slug of ['roadmapdb-article-one', 'roadmapdb-article-two', 'roadmapdb-article-three']) {
        articleIds.push(await mkArticle(client, slug, ownerId))
      }
      seeded = { ownerId, otherId, articleIds }
    } finally {
      client.release()
    }
  })

  after(async () => {
    if (pool) {
      const client = await pool.connect()
      try {
        await client.query(`set session_replication_role = 'replica'`)
        try {
          await client.query(`delete from content.community_articles where community_id in (select id from content.communities where slug like 'roadmapdb-%')`)
          await client.query(`delete from content.community_members where community_id in (select id from content.communities where slug like 'roadmapdb-%')`)
          await client.query(`delete from content.communities where slug like 'roadmapdb-%'`)
          await client.query(`delete from content.learning_path_items where path_id in (select id from content.learning_paths where slug like 'roadmapdb-%')`)
          await client.query(`delete from content.account_path_progress where path_id in (select id from content.learning_paths where slug like 'roadmapdb-%')`)
          await client.query(`delete from content.learning_paths where slug like 'roadmapdb-%'`)
          await client.query(`delete from content.governance_votes where proposal_id in (select id from content.governance_proposals where title like 'RoadmapDB %')`)
          await client.query(`delete from content.governance_proposals where title like 'RoadmapDB %'`)
          await client.query(`delete from content.article_revisions where article_id in (select id from content.articles where slug like 'roadmapdb-%')`)
          await client.query(`delete from content.articles where slug like 'roadmapdb-%'`)
          await client.query(`delete from content.contributors where username like 'roadmapdb-%'`)
        } finally {
          await client.query(`set session_replication_role = 'origin'`)
        }
      } finally {
        client.release()
        await pool.end()
      }
    }
  })

  it('enforces steward-only role changes and hides wallet addresses publicly', async () => {
    const { community } = await communities.create(OWNER, { name: 'RoadmapDB Community' })
    assert.match(community.slug, /^roadmapdb-community/)
    await communities.join(OTHER, community.slug)
    await communities.join(THIRD, community.slug)

    // Members cannot promote themselves or anyone else.
    await assert.rejects(() => communities.setMemberRole(OTHER, community.slug, 'roadmapdb-other', 'steward'), /stewards/)
    await assert.rejects(() => communities.setMemberRole(OTHER, community.slug, 'roadmapdb-third', 'steward'), /stewards/)

    // A steward promotes a member, then a steward demotes another steward.
    await communities.setMemberRole(OWNER, community.slug, 'roadmapdb-third', 'steward')
    await communities.setMemberRole(THIRD, community.slug, 'roadmapdb-other', 'steward')
    const demoted = await communities.setMemberRole(THIRD, community.slug, 'roadmapdb-other', 'member')
    assert.equal(demoted.member.role, 'member')

    // Public reads never leak wallet addresses.
    for (const payload of [
      await communities.getBySlug(community.slug),
      await communities.members(community.slug),
    ]) {
      const serialized = JSON.stringify(payload)
      assert.ok(!serialized.includes('ownerAddress'))
      assert.ok(!serialized.includes(OWNER))
      assert.ok(!serialized.includes(OTHER))
    }
  })

  it('reorders path items atomically and rolls back on failure', async () => {
    const { path } = await paths.create(OWNER, { title: 'RoadmapDB Path' })
    for (const slug of ['roadmapdb-article-one', 'roadmapdb-article-two', 'roadmapdb-article-three']) {
      await paths.addItem(OWNER, path.slug, { articleSlug: slug })
    }

    const { reorderPathItems, listPathItems } = await import('../src/repositories/learning-path-repository.mjs')
    const pathId = (await paths.getBySlug(path.slug, { ownerAddress: OWNER })).path.id

    // Reverse the order inside one transaction — the (path_id, position)
    // primary key makes naive one-at-a-time updates fail.
    const reversed = [...seeded.articleIds].reverse()
    await db.withTransaction((client) => reorderPathItems(client, pathId, reversed))
    let items = await listPathItems(db, pathId)
    assert.deepEqual(items.map((i) => i.articleSlug), [
      'roadmapdb-article-three', 'roadmapdb-article-two', 'roadmapdb-article-one',
    ])
    assert.deepEqual(items.map((i) => i.position), [1, 2, 3])

    // A failure mid-reorder rolls the whole transaction back.
    await assert.rejects(() => db.withTransaction(async (client) => {
      await reorderPathItems(client, pathId, seeded.articleIds)
      throw new Error('boom')
    }), /boom/)
    items = await listPathItems(db, pathId)
    assert.deepEqual(items.map((i) => i.articleSlug), [
      'roadmapdb-article-three', 'roadmapdb-article-two', 'roadmapdb-article-one',
    ])
  })

  it('enforces governance duplicate votes, deadlines and quorum outcomes', async () => {
    const closesAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()

    // Duplicate votes are rejected (service-level and insert-only storage).
    const { proposal } = await governance.create(OWNER, {
      title: 'RoadmapDB Duplicate Vote', body: 'Body.', closesAt, quorum: 1, passThreshold: 0.5 + 0.001,
    })
    await governance.vote(OTHER, proposal.id, { choice: 'for' })
    await assert.rejects(() => governance.vote(OTHER, proposal.id, { choice: 'against' }), /already voted/)

    // Post-deadline votes are rejected even while status is still 'open'.
    const expired = await governance.create(OWNER, {
      title: 'RoadmapDB Expired Vote', body: 'Body.', closesAt, quorum: 1,
    })
    await pool.query(`update content.governance_proposals set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 hour' where id = $1`, [expired.proposal.id])
    await assert.rejects(() => governance.vote(THIRD, expired.proposal.id, { choice: 'for' }), /voting period/)

    // Finalization: quorum + threshold determine the outcome.
    const passed = await governance.create(OWNER, {
      title: 'RoadmapDB Passes', body: 'Body.', closesAt, quorum: 2, passThreshold: 0.6,
    })
    await governance.vote(OTHER, passed.proposal.id, { choice: 'for' })
    await governance.vote(THIRD, passed.proposal.id, { choice: 'for' })
    await pool.query(`update content.governance_proposals set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 hour' where id = $1`, [passed.proposal.id])
    const passedResult = await governance.close(passed.proposal.id)
    assert.equal(passedResult.closed, true)
    assert.equal(passedResult.proposal.status, 'passed')
    assert.equal(passedResult.proposal.tally.quorumMet, true)

    const failed = await governance.create(OWNER, {
      title: 'RoadmapDB Fails Quorum', body: 'Body.', closesAt, quorum: 5,
    })
    await governance.vote(OTHER, failed.proposal.id, { choice: 'for' })
    await pool.query(`update content.governance_proposals set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 hour' where id = $1`, [failed.proposal.id])
    const failedResult = await governance.close(failed.proposal.id)
    assert.equal(failedResult.proposal.status, 'failed')
    assert.equal(failedResult.proposal.tally.quorumMet, false)

    const threshold = await governance.create(OWNER, {
      title: 'RoadmapDB Threshold', body: 'Body.', closesAt, quorum: 2, passThreshold: 0.8,
    })
    await governance.vote(OTHER, threshold.proposal.id, { choice: 'for' })
    await governance.vote(THIRD, threshold.proposal.id, { choice: 'against' })
    await pool.query(`update content.governance_proposals set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 hour' where id = $1`, [threshold.proposal.id])
    const thresholdResult = await governance.close(threshold.proposal.id)
    assert.equal(thresholdResult.proposal.status, 'failed')
    assert.equal(thresholdResult.proposal.tally.quorumMet, true)
  })
})
