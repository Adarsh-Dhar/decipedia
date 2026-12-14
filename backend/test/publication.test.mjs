import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { hashArticleContent } from '../src/content-hash.mjs'
import { createPublicationService } from '../src/services/publication-service.mjs'
import { publishArticleRevision } from '../src/services/indexing-service.mjs'
import { cleanupFixtures, ensureTopic, makeWallet } from '../test-support/fixtures.mjs'

// Safety-net coverage for the publication prepare/submit/status workflow.
// Requires DECIPEDIA_TEST_DATABASE_URL (or DATABASE_URL); skipped otherwise.
const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL || process.env.DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

const CONFIG = { chainId: 'dev', rpcUrl: 'http://127.0.0.1:26657', realmPath: 'gno.land/r/dev/articles' }
const OWNER = makeWallet('pubtest-owner')
const OTHER = makeWallet('pubtest-other')
const STRANGER = makeWallet('pubtest-stranger')

let pool
let db
let service
let ownerContributorId
let otherContributorId

function article(overrides = {}) {
  return {
    title: 'Pubtest Alpha',
    summary: 'A summary for the publication tests.',
    topic: 'Pubtest Topic',
    tags: ['b', 'a'],
    content: '# Heading\n\nBody text for the publication tests.',
    references: ['https://example.com/ref-b', 'https://example.com/ref-a'],
    ...overrides,
  }
}

suite('publication service (requires DECIPEDIA_TEST_DATABASE_URL)', () => {
  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    db = {
      query: (text, values) => pool.query(text, values),
      withTransaction: async (callback) => {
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
      },
    }
    await cleanupFixtures(pool, 'pubtest')
    await ensureTopic(pool, 'pubtest-topic', 'Pubtest Topic')
    const owner = await pool.query(
      `insert into content.contributors (username, name, owner_address, wallet_address)
       values ('pubtest-owner', 'Pubtest Owner', $1, $1) returning id`, [OWNER])
    ownerContributorId = owner.rows[0].id
    const other = await pool.query(
      `insert into content.contributors (username, name, owner_address, wallet_address)
       values ('pubtest-other', 'Pubtest Other', $1, $1) returning id`, [OTHER])
    otherContributorId = other.rows[0].id
    service = createPublicationService(db, CONFIG)
  })

  after(async () => {
    if (pool) {
      await cleanupFixtures(pool, 'pubtest')
      await pool.end()
    }
  })

  it('prepares an article-create intent with the exact contract arguments', async () => {
    const prepared = await service.prepare({
      userId: OWNER,
      input: { kind: 'article-create', walletAddress: OWNER, idempotencyKey: 'pubtest-key-create-1', article: article() },
    })
    assert.equal(prepared.status, 'awaiting-wallet')
    assert.equal(prepared.expectedWalletAddress, OWNER)
    assert.equal(prepared.transaction.functionName, 'PublishArticle')
    assert.equal(prepared.transaction.realmPath, CONFIG.realmPath)
    const [slug, title, summary, topic, tagsArg, referencesArg, content] = prepared.transaction.args
    assert.equal(slug, 'pubtest-alpha')
    assert.equal(title, 'Pubtest Alpha')
    assert.equal(summary, 'A summary for the publication tests.')
    assert.equal(topic, 'Pubtest Topic')
    assert.equal(tagsArg, 'a,b')
    assert.equal(referencesArg, 'https://example.com/ref-a,https://example.com/ref-b')
    assert.equal(content, '# Heading\n\nBody text for the publication tests.')
    assert.equal(prepared.contentHash, hashArticleContent({
      title: 'Pubtest Alpha', summary, topic: 'Pubtest Topic', tags: ['a', 'b'], content,
      references: ['https://example.com/ref-a', 'https://example.com/ref-b'],
    }))
  })

  it('is idempotent for an identical request and rejects reuse with different content', async () => {
    const input = { kind: 'article-create', walletAddress: OWNER, idempotencyKey: 'pubtest-key-create-1', article: article() }
    const again = await service.prepare({ userId: OWNER, input })
    const first = await service.prepare({ userId: OWNER, input })
    assert.equal(again.publicationId, first.publicationId)
    await assert.rejects(
      service.prepare({ userId: OWNER, input: { ...input, article: article({ content: 'Different body.' }) } }),
      (error) => error.status === 409,
    )
  })

  it('requires a linked contributor profile', async () => {
    await assert.rejects(
      service.prepare({ userId: STRANGER, input: { kind: 'article-create', idempotencyKey: 'pubtest-key-stranger', article: article({ title: 'Pubtest Stranger' }) } }),
      (error) => error.status === 403,
    )
  })

  it('rejects a mismatched wallet address and invalid kinds', async () => {
    await assert.rejects(
      service.prepare({ userId: OWNER, input: { kind: 'article-create', walletAddress: OTHER, idempotencyKey: 'pubtest-key-mismatch', article: article({ title: 'Pubtest Mismatch' }) } }),
      (error) => error.status === 403,
    )
    await assert.rejects(
      service.prepare({ userId: OWNER, input: { kind: 'nope', idempotencyKey: 'pubtest-key-kind', article: article() } }),
      (error) => error.status === 400,
    )
  })

  it('validates article fields', async () => {
    await assert.rejects(
      service.prepare({ userId: OWNER, input: { kind: 'article-create', idempotencyKey: 'pubtest-key-bad-1', article: article({ references: ['ftp://example.com/x'] }) } }),
      (error) => error.status === 400,
    )
    await assert.rejects(
      service.prepare({ userId: OWNER, input: { kind: 'article-create', idempotencyKey: 'pubtest-key-bad-2', article: article({ title: '' }) } }),
      (error) => error.status === 400,
    )
    await assert.rejects(
      service.prepare({ userId: OWNER, input: { kind: 'article-create', idempotencyKey: 'short', article: article() } }),
      (error) => error.status === 400,
    )
  })

  describe('revisions of an existing article', () => {
    const SLUG = 'pubtest-existing'
    before(async () => {
      const topicRow = await pool.query(`select id from content.topics where slug = 'pubtest-topic'`)
      const published = await publishArticleRevision(pool, {
        slug: SLUG, title: 'Pubtest Existing', summary: 'Existing article.', topicId: topicRow.rows[0].id, topicName: 'Pubtest Topic',
        tags: [], content: 'First revision body.', references: [], authorId: ownerContributorId, revisionSummary: 'Initial publication',
      })
      // The owner's wallet is established by a confirmed article-create intent.
      await pool.query(
        `insert into content.publication_intents
           (owner_address, contributor_id, kind, slug, snapshot, content_hash, expected_wallet_address,
            expected_revision_number, chain_id, realm_path, status, transaction_hash, article_id, revision_id,
            idempotency_key, expires_at)
         values ($1, $2, 'article-create', $3, '{}'::jsonb, $4, $1, 1, 'dev', $5, 'confirmed', 'pubtest-tx-existing',
                 $6, $7, 'pubtest-key-existing', now() + interval '1 day')`,
        [OWNER, ownerContributorId, SLUG, published.contentHash, CONFIG.realmPath, published.articleId, published.revisionId],
      )
    })

    it('prepares a revision for the original author with the next revision number', async () => {
      const prepared = await service.prepare({
        userId: OWNER,
        input: { kind: 'article-revision', articleSlug: SLUG, revisionSummary: 'Clarified body', idempotencyKey: 'pubtest-key-rev-1', article: article({ title: 'Pubtest Existing', content: 'Second revision body.' }) },
      })
      assert.equal(prepared.transaction.args[0], SLUG)
      const intent = await pool.query(`select expected_revision_number, snapshot from content.publication_intents where id = $1`, [prepared.publicationId])
      assert.equal(intent.rows[0].expected_revision_number, 2)
      assert.ok(intent.rows[0].snapshot.expectedPreviousHash)
    })

    it('refuses revisions from anyone but the original author', async () => {
      await assert.rejects(
        service.prepare({
          userId: OTHER,
          input: { kind: 'article-revision', articleSlug: SLUG, revisionSummary: 'Hijack', idempotencyKey: 'pubtest-key-rev-2', article: article({ title: 'Pubtest Existing', content: 'Hijacked body.' }) },
        }),
        (error) => error.status === 403,
      )
    })

    it('returns 404 for unknown articles', async () => {
      await assert.rejects(
        service.prepare({
          userId: OWNER,
          input: { kind: 'article-revision', articleSlug: 'pubtest-missing', revisionSummary: 'x', idempotencyKey: 'pubtest-key-rev-3', article: article() },
        }),
        (error) => error.status === 404,
      )
    })
  })

  describe('article forks', () => {
    const SOURCE_SLUG = 'pubtest-existing'

    it('prepares a ForkArticle intent seeded from the source revision', async () => {
      const prepared = await service.prepare({
        userId: OTHER,
        input: {
          kind: 'article-fork', walletAddress: OTHER, sourceSlug: SOURCE_SLUG,
          articleSlug: 'pubtest-fork-one',
          article: article({ title: 'Pubtest Fork One', content: 'Forked body text.' }),
          idempotencyKey: 'pubtest-key-fork-1',
        },
      })
      assert.equal(prepared.transaction.functionName, 'ForkArticle')
      const [slug, sourceSlug, sourceHash, title] = prepared.transaction.args
      assert.equal(slug, 'pubtest-fork-one')
      assert.equal(sourceSlug, SOURCE_SLUG)
      assert.match(sourceHash, /^[0-9a-f]{64}$/)
      assert.equal(title, 'Pubtest Fork One')

      const intent = await pool.query(`select kind, expected_revision_number, snapshot from content.publication_intents where id = $1`, [prepared.publicationId])
      assert.equal(intent.rows[0].kind, 'article-fork')
      assert.equal(intent.rows[0].expected_revision_number, 1)
      const snapshot = intent.rows[0].snapshot
      assert.equal(snapshot.forkOf.sourceSlug, SOURCE_SLUG)
      assert.equal(snapshot.forkOf.sourceContentHash, sourceHash)
      assert.ok(snapshot.forkOf.sourceArticleId)
      assert.ok(snapshot.forkOf.sourceRevisionId)
    })

    it('pins the fork to a specific source revision when requested', async () => {
      const revision = await pool.query(
        `select r.id, r.content_hash from content.article_revisions r
           join content.articles a on a.current_revision_id = r.id
          where a.slug = $1`, [SOURCE_SLUG])
      const prepared = await service.prepare({
        userId: OTHER,
        input: {
          kind: 'article-fork', walletAddress: OTHER, sourceSlug: SOURCE_SLUG,
          sourceRevisionId: revision.rows[0].id,
          article: article({ title: 'Pubtest Fork Pinned' }),
          idempotencyKey: 'pubtest-key-fork-pinned',
        },
      })
      assert.equal(prepared.transaction.args[2], revision.rows[0].content_hash)
    })

    it('rejects unknown sources, foreign revisions and non-contributors', async () => {
      await assert.rejects(
        service.prepare({
          userId: OTHER,
          input: { kind: 'article-fork', walletAddress: OTHER, sourceSlug: 'pubtest-missing', article: article({ title: 'Pubtest Fork X' }), idempotencyKey: 'pubtest-key-fork-missing' },
        }),
        (error) => error.status === 404,
      )
      await assert.rejects(
        service.prepare({
          userId: OTHER,
          input: { kind: 'article-fork', walletAddress: OTHER, sourceSlug: SOURCE_SLUG, sourceRevisionId: crypto.randomUUID(), article: article({ title: 'Pubtest Fork Y' }), idempotencyKey: 'pubtest-key-fork-badrev' },
        }),
        (error) => error.status === 400,
      )
      await assert.rejects(
        service.prepare({
          userId: STRANGER,
          input: { kind: 'article-fork', walletAddress: STRANGER, sourceSlug: SOURCE_SLUG, article: article({ title: 'Pubtest Fork Z' }), idempotencyKey: 'pubtest-key-fork-stranger' },
        }),
        (error) => error.status === 403,
      )
    })
  })

  it('submits a transaction hash once and reports status', async () => {
    const prepared = await service.prepare({
      userId: OWNER,
      input: { kind: 'article-create', walletAddress: OWNER, idempotencyKey: 'pubtest-key-submit-1', article: article({ title: 'Pubtest Submit' }) },
    })
    const submitted = await service.submit({ userId: OWNER, publicationId: prepared.publicationId, input: { transactionHash: 'PUBTESTTX1', chainId: 'dev' } })
    assert.equal(submitted.status, 'submitted')
    assert.equal(submitted.transactionHash, 'PUBTESTTX1')
    const repeated = await service.submit({ userId: OWNER, publicationId: prepared.publicationId, input: { transactionHash: 'PUBTESTTX1', chainId: 'dev' } })
    assert.equal(repeated.status, 'submitted')
    await assert.rejects(
      service.submit({ userId: OWNER, publicationId: prepared.publicationId, input: { transactionHash: 'PUBTESTTX2', chainId: 'dev' } }),
      (error) => error.status === 409,
    )
    await assert.rejects(
      service.submit({ userId: OWNER, publicationId: prepared.publicationId, input: { transactionHash: 'PUBTESTTX1', chainId: 'wrong' } }),
      (error) => error.status === 400,
    )
    const status = await service.status({ userId: OWNER, publicationId: prepared.publicationId })
    assert.equal(status.status, 'submitted')
    // Other accounts cannot read or submit someone else's intent.
    await assert.rejects(service.status({ userId: OTHER, publicationId: prepared.publicationId }), (error) => error.status === 404)
    void otherContributorId
  })
})
