import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { canonicalReviewBundle, hashReviewBundle, REVIEW_BUNDLE_VERSION } from '../src/review-hash.mjs'
import { evaluateProposal } from '../src/review-policy.mjs'
import { articleEditors, findArticleState, parseRealmState } from '../src/indexer/realm-state.mjs'

const review = (reviewerId, verdict, isOwner = false) => ({ reviewerId, verdict, isOwner })

describe('evaluateProposal', () => {
  it('stays open without enough approvals', () => {
    assert.equal(evaluateProposal({ reviews: [], approvalsRequired: 2 }).status, 'open')
    assert.equal(evaluateProposal({ reviews: [review('a', 'approved')], approvalsRequired: 2 }).status, 'open')
  })

  it('approves at the required number of approvals', () => {
    const result = evaluateProposal({ reviews: [review('a', 'approved'), review('b', 'approved')], approvalsRequired: 2 })
    assert.equal(result.status, 'approved')
    assert.equal(result.approvals, 2)
  })

  it('does not approve while a reviewer requests changes', () => {
    const result = evaluateProposal({ reviews: [review('a', 'approved'), review('b', 'approved'), review('c', 'changes_requested')], approvalsRequired: 2 })
    assert.equal(result.status, 'open')
    assert.equal(result.changeRequests, 1)
  })

  it('lets a single owner approval decide, even over change requests', () => {
    assert.equal(evaluateProposal({ reviews: [review('o', 'approved', true)], approvalsRequired: 3 }).status, 'approved')
    assert.equal(evaluateProposal({ reviews: [review('c', 'changes_requested'), review('o', 'approved', true)], approvalsRequired: 3 }).status, 'approved')
  })

  it('rejects on an owner rejection or enough rejections', () => {
    assert.equal(evaluateProposal({ reviews: [review('o', 'rejected', true), review('a', 'approved'), review('b', 'approved')], approvalsRequired: 2 }).status, 'rejected')
    assert.equal(evaluateProposal({ reviews: [review('a', 'rejected'), review('b', 'rejected')], approvalsRequired: 2 }).status, 'rejected')
    assert.equal(evaluateProposal({ reviews: [review('a', 'rejected')], approvalsRequired: 2 }).status, 'open')
  })

  it('clamps nonsensical thresholds to at least one approval', () => {
    assert.equal(evaluateProposal({ reviews: [], approvalsRequired: 0 }).required, 1)
    assert.equal(evaluateProposal({ reviews: [review('a', 'approved')], approvalsRequired: 0 }).status, 'approved')
  })
})

describe('review bundle hash', () => {
  const base = {
    articleSlug: 'an-article',
    baseContentHash: 'a'.repeat(64),
    proposedContentHash: 'b'.repeat(64),
    proposer: 'G1PROPOSER',
    reviews: [
      { reviewer: 'g1zzz', verdict: 'approved', body: 'Looks good\r\n' },
      { reviewer: 'g1aaa', verdict: 'approved', body: 'Sources check out' },
    ],
  }

  it('is a versioned, canonical structure sorted by reviewer', () => {
    const bundle = canonicalReviewBundle(base)
    assert.equal(bundle.version, REVIEW_BUNDLE_VERSION)
    assert.deepEqual(bundle.reviews.map((entry) => entry.reviewer), ['g1aaa', 'g1zzz'])
    assert.equal(bundle.proposer, 'g1proposer')
    assert.deepEqual(Object.keys(bundle), ['version', 'articleSlug', 'baseContentHash', 'proposedContentHash', 'proposer', 'reviews'])
  })

  it('is independent of review order, body line endings and timestamps', () => {
    const reordered = { ...base, reviews: [...base.reviews].reverse().map((entry) => ({ ...entry, createdAt: 'ignored' })) }
    assert.equal(hashReviewBundle(base), hashReviewBundle(reordered))
    const lf = { ...base, reviews: base.reviews.map((entry) => ({ ...entry, body: entry.body.replace(/\r\n/g, '\n') })) }
    assert.equal(hashReviewBundle(base), hashReviewBundle(lf))
  })

  it('changes when any committed field changes', () => {
    const original = hashReviewBundle(base)
    assert.match(original, /^[0-9a-f]{64}$/)
    assert.notEqual(original, hashReviewBundle({ ...base, proposedContentHash: 'c'.repeat(64) }))
    assert.notEqual(original, hashReviewBundle({ ...base, reviews: [{ ...base.reviews[0], verdict: 'rejected' }, base.reviews[1]] }))
    assert.notEqual(original, hashReviewBundle({ ...base, reviews: [{ ...base.reviews[0], body: 'Different text' }, base.reviews[1]] }))
    assert.notEqual(original, hashReviewBundle({ ...base, articleSlug: 'other' }))
  })

  it('matches a pinned vector so the format cannot drift silently', () => {
    assert.equal(hashReviewBundle({
      articleSlug: 'vector', baseContentHash: '1'.repeat(64), proposedContentHash: '2'.repeat(64),
      proposer: 'g1p', reviews: [{ reviewer: 'g1r', verdict: 'approved', body: 'ok' }],
    }), '5a1170cb43a84f7ba0401635b43843ee746d5493a23cf640f0e24ae5490963c7')
  })
})

describe('realm state helpers', () => {
  const rendered = readFileSync(new URL('./fixtures/realm-render.json', import.meta.url), 'utf8')

  it('parses the realm Render() output produced by the Gno code', () => {
    const state = parseRealmState(rendered)
    const article = findArticleState(state, 'fixture-article')
    assert.equal(article.currentRevision, 2)
    assert.deepEqual(articleEditors(article), ['g1' + 'b'.repeat(38)])
    assert.equal(article.revisions[1].proposer, 'g1' + 'c'.repeat(38))
    assert.equal(article.revisions[1].reviewHash, 'ab'.repeat(32))
    assert.equal(article.revisions[0].reviewHash, '')
  })

  it('tolerates strings, objects and garbage', () => {
    assert.equal(parseRealmState('not json'), null)
    assert.equal(parseRealmState(null), null)
    assert.equal(findArticleState({ articles: 'nope' }, 'x'), null)
    assert.equal(findArticleState(parseRealmState(rendered), 'missing'), null)
    assert.deepEqual(articleEditors({}), [])
  })
})
