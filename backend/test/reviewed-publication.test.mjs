import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import pg from 'pg'
import { hashArticleContent } from '../src/content-hash.mjs'
import { verifyPublicationTransaction } from '../src/indexer/transaction-verifier.mjs'
import { getArticlePublisherWallet } from '../src/repositories/ownership-repository.mjs'
import { publishArticleRevision, publishConfirmedPublication } from '../src/services/indexing-service.mjs'
import { cleanupFixtures, ensureTopic, makeWallet } from '../test-support/fixtures.mjs'

// ---------------------------------------------------------------------------
// Verifier: PublishReviewedRevision (pure; uses real Render() output produced
// by the Gno realm code so the realm and the indexer cannot drift apart).
// ---------------------------------------------------------------------------

const realm = JSON.parse(readFileSync(new URL('./fixtures/realm-render.json', import.meta.url), 'utf8'))
const OWNER = `g1${'a'.repeat(38)}`
const EDITOR = `g1${'b'.repeat(38)}`
const PROPOSER = `g1${'c'.repeat(38)}`
const STRANGER = `g1${'d'.repeat(38)}`
const REVIEW_HASH = 'ab'.repeat(32)
const REALM_PATH = 'gno.land/r/dev/articles'

describe('verifyPublicationTransaction: reviewed revisions', () => {
  const article = realm.articles[0]
  const [first, second] = article.revisions
  const args = [article.slug, 'Fixture', 'Summary', 'Topic', 'a,b', 'https://example.com/x', 'Body two', PROPOSER, REVIEW_HASH]
  const intent = {
    id: 'reviewed-1',
    slug: article.slug,
    contentHash: second.contentHash,
    expectedWalletAddress: EDITOR,
    expectedRevisionNumber: 2,
    chainId: 'dev',
    realmPath: REALM_PATH,
    snapshot: { functionName: 'PublishReviewedRevision', proposerWallet: PROPOSER, reviewHash: REVIEW_HASH, expectedPreviousHash: first.contentHash },
  }
  const txFor = (overrides = {}) => ({
    tx_result: { code: 0 },
    tx: { msg: [{ '@type': '/vm.m_call', caller: EDITOR, send: '', pkg_path: REALM_PATH, func: 'PublishReviewedRevision', args, ...overrides }] },
  })
  const verify = (over = {}) => verifyPublicationTransaction({
    tx: over.tx ?? txFor(), intent: over.intent ?? intent, renderedState: over.state ?? realm, realmPath: REALM_PATH, chainId: 'dev',
  })

  it('realm fixture matches the expectations of this suite', () => {
    assert.equal(article.author, OWNER)
    assert.deepEqual(article.editors, [EDITOR])
    assert.equal(second.proposer, PROPOSER)
    assert.equal(second.reviewHash, REVIEW_HASH)
  })

  it('confirms a merge signed by a granted editor and surfaces attribution', () => {
    const result = verify()
    assert.equal(result.status, 'confirmed')
    assert.equal(result.revision.proposer, PROPOSER)
    assert.equal(result.revision.reviewHash, REVIEW_HASH)
    assert.equal(result.revision.author, EDITOR)
  })

  it('rejects a signer that is neither the owner nor an editor', () => {
    const state = structuredClone(realm)
    state.articles[0].editors = []
    assert.equal(verify({ state }).status, 'failed')
    assert.equal(verify({ state }).reason, 'NOT_AUTHORIZED')
  })

  it('rejects wrong proposer or review-hash arguments', () => {
    const wrongProposer = txFor({ args: [...args.slice(0, 7), STRANGER, REVIEW_HASH] })
    assert.equal(verify({ tx: wrongProposer }).reason, 'ARGUMENTS_MISMATCH')
    const wrongHash = txFor({ args: [...args.slice(0, 8), 'cd'.repeat(32)] })
    assert.equal(verify({ tx: wrongHash }).reason, 'ARGUMENTS_MISMATCH')
  })

  it('rejects when on-chain attribution differs from the prepared intent', () => {
    const state = structuredClone(realm)
    state.articles[0].revisions[1].proposer = STRANGER
    assert.equal(verify({ state }).reason, 'ATTRIBUTION_MISMATCH')
    const state2 = structuredClone(realm)
    state2.articles[0].revisions[1].reviewHash = 'cd'.repeat(32)
    assert.equal(verify({ state: state2 }).reason, 'ATTRIBUTION_MISMATCH')
  })

  it('does not let a PublishArticle call satisfy a reviewed intent', () => {
    const legacyCall = txFor({ func: 'PublishArticle', args: args.slice(0, 7) })
    assert.equal(verify({ tx: legacyCall }).reason, 'WRONG_TRANSACTION')
  })

  it('keeps the original PublishArticle path owner-only (editors cannot use it)', () => {
    const legacyIntent = { ...intent, snapshot: { expectedPreviousHash: first.contentHash } }
    const legacyTx = txFor({ func: 'PublishArticle', args: args.slice(0, 7) })
    const result = verify({ tx: legacyTx, intent: legacyIntent })
    assert.equal(result.status, 'failed')
    assert.equal(result.reason, 'AUTHOR_MISMATCH')
  })

  it('requires the intent to carry proposer and review hash', () => {
    const bare = { ...intent, snapshot: { functionName: 'PublishReviewedRevision', expectedPreviousHash: first.contentHash } }
    assert.equal(verify({ intent: bare }).reason, 'ARGUMENTS_MISMATCH')
  })
})

// ---------------------------------------------------------------------------
// Indexer: attribution, proposal merge, fork link, owner stays the owner.
// ---------------------------------------------------------------------------

const databaseUrl = process.env.DECIPEDIA_TEST_DATABASE_URL || process.env.DATABASE_URL
const suite = databaseUrl ? describe : describe.skip

suite('publishConfirmedPublication: reviewed merges and forks (requires DECIPEDIA_TEST_DATABASE_URL)', () => {
  const P = 'revpub'
  const ownerWallet = makeWallet('revpub-owner')
  const editorWallet = makeWallet('revpub-editor')
  const proposerWallet = makeWallet('revpub-proposer')
  const forkerWallet = makeWallet('revpub-forker')
  const SLUG = 'revpub-article'
  const FORK_SLUG = 'revpub-fork'
  let pool
  let ids = {}

  async function inTransaction(callback) {
    const client = await pool.connect()
    try {
      await client.query('begin')
      const result = await callback(client)
      await client.query('commit')
      return result
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  }

  async function insertIntent({ kind, slug, contributorId, wallet, snapshot, contentHash, revisionNumber, key, status = 'submitted', tx = null, articleId = null, revisionId = null }) {
    const result = await pool.query(
      `insert into content.publication_intents
         (owner_address, contributor_id, kind, slug, snapshot, content_hash, expected_wallet_address,
          expected_revision_number, chain_id, realm_path, status, transaction_hash, article_id, revision_id,
          idempotency_key, expires_at)
       values ($1, $2, $3, $4, $5::jsonb, $6, $1, $7, 'dev', $8, $9, $10, $11, $12, $13, now() + interval '1 day')
       returning id`,
      [wallet, contributorId, kind, slug, JSON.stringify(snapshot), contentHash, revisionNumber, REALM_PATH, status, tx, articleId, revisionId, key],
    )
    return result.rows[0].id
  }

  before(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
    await cleanupFixtures(pool, P)
    const topicId = await ensureTopic(pool, 'revpub-topic', 'Revpub Topic')
    const contributor = async (username, wallet) => (await pool.query(
      `insert into content.contributors (username, name, owner_address, wallet_address, is_public)
       values ($1, $1, $2, $2, true) returning id`, [username, wallet])).rows[0].id
    ids.owner = await contributor('revpub-owner', ownerWallet)
    ids.editor = await contributor('revpub-editor', editorWallet)
    ids.proposer = await contributor('revpub-proposer', proposerWallet)
    ids.forker = await contributor('revpub-forker', forkerWallet)

    const first = await publishArticleRevision(pool, {
      slug: SLUG, title: 'Revpub Article', summary: 'Summary.', topicId, topicName: 'Revpub Topic', tags: [],
      content: 'First body.', references: [], authorId: ids.owner, revisionSummary: 'Initial publication',
    })
    ids.articleId = first.articleId
    ids.firstRevisionId = first.revisionId
    ids.firstHash = first.contentHash
    // The owner's wallet is fixed by the confirmed article-create intent.
    await insertIntent({
      kind: 'article-create', slug: SLUG, contributorId: ids.owner, wallet: ownerWallet, snapshot: {},
      contentHash: first.contentHash, revisionNumber: 1, key: 'revpub-key-create', status: 'confirmed',
      tx: 'revpub-tx-create', articleId: first.articleId, revisionId: first.revisionId,
    })
  })

  after(async () => {
    if (pool) {
      await cleanupFixtures(pool, P)
      await pool.end()
    }
  })

  it('credits the proposer, records attribution and marks the proposal merged', async () => {
    const article = { title: 'Revpub Article', summary: 'Summary.', topic: 'Revpub Topic', tags: [], content: 'Second body, proposed.', references: [] }
    const contentHash = hashArticleContent(article)
    const reviewHash = 'ef'.repeat(32)
    const proposal = await pool.query(
      `insert into content.edit_proposals
         (article_id, base_revision_id, proposer_id, title, summary, topic, tags, content, reference_urls,
          content_hash, status, review_hash)
       values ($1, $2, $3, $4, $5, $6, '{}', $7, '{}', $8, 'approved', $9) returning id`,
      [ids.articleId, ids.firstRevisionId, ids.proposer, article.title, article.summary, article.topic, article.content, contentHash, reviewHash],
    )
    ids.proposalId = proposal.rows[0].id
    const intentId = await insertIntent({
      kind: 'article-revision', slug: SLUG, contributorId: ids.editor, wallet: editorWallet,
      contentHash, revisionNumber: 2, key: 'revpub-key-merge', tx: 'revpub-tx-merge',
      snapshot: {
        functionName: 'PublishReviewedRevision', article, revisionSummary: 'Accepted proposal',
        expectedPreviousHash: ids.firstHash, proposalId: ids.proposalId, proposerContributorId: ids.proposer,
        proposerWallet, reviewHash,
      },
    })

    const result = await inTransaction((client) => publishConfirmedPublication(client, { intent: { id: intentId }, transactionHash: 'revpub-tx-merge' }))
    assert.equal(result.revisionNumber, 2)

    const revision = await pool.query(`select author_id, verification_status, transaction_hash from content.article_revisions where id = $1`, [result.revisionId])
    assert.equal(revision.rows[0].author_id, ids.proposer, 'content author is the proposer')
    assert.equal(revision.rows[0].verification_status, 'verified')

    const attribution = await pool.query(`select proposal_id, proposer_id, merged_by_id, review_hash from content.revision_attributions where revision_id = $1`, [result.revisionId])
    assert.equal(attribution.rows.length, 1)
    assert.equal(attribution.rows[0].proposal_id, ids.proposalId)
    assert.equal(attribution.rows[0].proposer_id, ids.proposer)
    assert.equal(attribution.rows[0].merged_by_id, ids.editor)
    assert.equal(attribution.rows[0].review_hash, reviewHash)

    const merged = await pool.query(`select status, merged_revision_id, merged_by_id from content.edit_proposals where id = $1`, [ids.proposalId])
    assert.equal(merged.rows[0].status, 'merged')
    assert.equal(merged.rows[0].merged_revision_id, result.revisionId)
    assert.equal(merged.rows[0].merged_by_id, ids.editor)

    // Replaying the confirmation is a no-op.
    const replay = await inTransaction((client) => publishConfirmedPublication(client, { intent: { id: intentId }, transactionHash: 'revpub-tx-merge' }))
    assert.equal(replay.alreadyConfirmed, true)
    const count = await pool.query(`select count(*)::int as n from content.revision_attributions where revision_id = $1`, [result.revisionId])
    assert.equal(count.rows[0].n, 1)
  })

  it('keeps the article owner as owner after an editor merge (regression: owner lockout)', async () => {
    // The latest confirmed intent now belongs to the editor; ownership must not follow it.
    assert.equal(await getArticlePublisherWallet(pool, SLUG, ids.articleId), ownerWallet)
  })

  it('records a fork link when a fork article is confirmed', async () => {
    const article = { title: 'Revpub Fork', summary: 'A fork.', topic: 'Revpub Topic', tags: [], content: 'First body, forked.', references: [] }
    const contentHash = hashArticleContent(article)
    const intentId = await insertIntent({
      kind: 'article-create', slug: FORK_SLUG, contributorId: ids.forker, wallet: forkerWallet,
      contentHash, revisionNumber: 1, key: 'revpub-key-fork', tx: 'revpub-tx-fork',
      snapshot: {
        functionName: 'PublishArticle', article, revisionSummary: 'Forked',
        forkOf: { sourceArticleId: ids.articleId, sourceRevisionId: ids.firstRevisionId },
      },
    })
    const result = await inTransaction((client) => publishConfirmedPublication(client, { intent: { id: intentId }, transactionHash: 'revpub-tx-fork' }))
    const fork = await pool.query(`select source_article_id, source_revision_id, forked_by_id from content.article_forks where fork_article_id = $1`, [result.articleId])
    assert.equal(fork.rows.length, 1)
    assert.equal(fork.rows[0].source_article_id, ids.articleId)
    assert.equal(fork.rows[0].source_revision_id, ids.firstRevisionId)
    assert.equal(fork.rows[0].forked_by_id, ids.forker)
    assert.equal(await getArticlePublisherWallet(pool, FORK_SLUG, result.articleId), forkerWallet)
  })
})

// ---------------------------------------------------------------------------
// Verifier: ForkArticle — the realm must record the same fork origin that the
// prepared intent froze, and the transaction arguments must name the exact
// source slug + source revision content hash.
// ---------------------------------------------------------------------------

describe('verifyPublicationTransaction: forks', () => {
  const FORKER = `g1${'e'.repeat(38)}`
  const SOURCE_SLUG = 'fork-source'
  const FORK_SLUG = 'fork-copy'
  const SOURCE_HASH = '11'.repeat(32)
  const FORK_HASH = '22'.repeat(32)
  const state = {
    articles: [
      {
        slug: SOURCE_SLUG, author: OWNER, editors: [], currentRevision: 1,
        revisions: [{ number: 1, author: OWNER, proposer: '', reviewHash: '', title: 'Source', contentHash: SOURCE_HASH, previousContentHash: '', tags: [], references: [] }],
      },
      {
        slug: FORK_SLUG, author: FORKER, editors: [], currentRevision: 1,
        forkOf: { sourceSlug: SOURCE_SLUG, sourceContentHash: SOURCE_HASH },
        revisions: [{ number: 1, author: FORKER, proposer: '', reviewHash: '', title: 'Fork', contentHash: FORK_HASH, previousContentHash: '', tags: ['a'], references: ['https://example.com/x'] }],
      },
    ],
  }
  const args = [FORK_SLUG, SOURCE_SLUG, SOURCE_HASH, 'Fork', 'Fork summary', 'Topic', 'a', 'https://example.com/x', 'Fork body']
  const intent = {
    id: 'fork-1', slug: FORK_SLUG, contentHash: FORK_HASH, expectedWalletAddress: FORKER,
    expectedRevisionNumber: 1, chainId: 'dev', realmPath: REALM_PATH,
    snapshot: {
      functionName: 'ForkArticle', expectedPreviousHash: null,
      forkOf: { sourceArticleId: 'src-id', sourceSlug: SOURCE_SLUG, sourceRevisionId: 'src-rev', sourceContentHash: SOURCE_HASH },
      args,
    },
  }
  const txFor = (overrides = {}) => ({
    tx_result: { code: 0 },
    tx: { msg: [{ '@type': '/vm.m_call', caller: FORKER, send: '', pkg_path: REALM_PATH, func: 'ForkArticle', args, ...overrides }] },
  })
  const verify = (over = {}) => verifyPublicationTransaction({
    tx: over.tx ?? txFor(), intent: over.intent ?? intent, renderedState: over.state ?? state, realmPath: REALM_PATH, chainId: 'dev',
  })

  it('confirms a verified fork and exposes the on-chain origin', () => {
    const result = verify()
    assert.equal(result.status, 'confirmed')
    assert.equal(result.article.slug, FORK_SLUG)
    assert.equal(result.revision.number, 1)
  })

  it('rejects a PublishArticle call for a fork intent', () => {
    const legacy = txFor({ func: 'PublishArticle', args: args.slice(0, 7) })
    assert.equal(verify({ tx: legacy }).reason, 'WRONG_TRANSACTION')
  })

  it('rejects wrong source slug or source content hash arguments', () => {
    const wrongSlug = txFor({ args: [FORK_SLUG, 'other-source', SOURCE_HASH, ...args.slice(3)] })
    assert.equal(verify({ tx: wrongSlug }).reason, 'ARGUMENTS_MISMATCH')
    const wrongHash = txFor({ args: [FORK_SLUG, SOURCE_SLUG, '33'.repeat(32), ...args.slice(3)] })
    assert.equal(verify({ tx: wrongHash }).reason, 'ARGUMENTS_MISMATCH')
  })

  it('rejects when realm state lacks the fork origin record', () => {
    const noOrigin = structuredClone(state)
    delete noOrigin.articles[1].forkOf
    assert.equal(verify({ state: noOrigin }).reason, 'FORK_ORIGIN_MISMATCH')
    const wrongOrigin = structuredClone(state)
    wrongOrigin.articles[1].forkOf = { sourceSlug: 'other', sourceContentHash: SOURCE_HASH }
    assert.equal(verify({ state: wrongOrigin }).reason, 'FORK_ORIGIN_MISMATCH')
  })

  it('rejects a signer that is not the fork author', () => {
    const strangerTx = txFor({ caller: STRANGER })
    assert.equal(verify({ tx: strangerTx }).reason, 'SIGNER_MISMATCH')
    const wrongAuthor = structuredClone(state)
    wrongAuthor.articles[1].author = STRANGER
    wrongAuthor.articles[1].revisions[0].author = STRANGER
    assert.equal(verify({ state: wrongAuthor }).reason, 'AUTHOR_MISMATCH')
  })
})
