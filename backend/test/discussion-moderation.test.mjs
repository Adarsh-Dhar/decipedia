import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createDiscussionService } from '../src/services/discussion-service.mjs'

// Unit tests for moderateDiscussion() transaction semantics. The fake db
// mimics a transactional client: writes issued inside withTransaction are
// buffered and only applied to the store on success, so a failed audit
// insert must roll the visibility change back too.

const DISCUSSION_ID = '11111111-1111-4111-8111-111111111111'
const REPORT_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_REPORT_ID = '33333333-3333-4333-8333-333333333333'
const MODERATOR = 'g1moderator'

function createFakeDb({ failAuditInsert = false, updateReturnsRow = true } = {}) {
  const store = { discussionStatus: 'visible', auditActions: [] }
  const queries = []
  let pending = null

  const exec = (text, values) => {
    queries.push(text)
    if (text.includes('content.moderators')) return { rows: [{}] }
    if (text.includes('from content.discussion_reports r')) {
      const id = values?.[0]
      if (id === REPORT_ID) {
        return { rows: [{ id: REPORT_ID, discussionId: DISCUSSION_ID, status: 'open' }] }
      }
      return { rows: [] }
    }
    if (text.includes('from content.article_discussions d')) {
      return { rows: [{ id: DISCUSSION_ID, articleId: 'a', status: store.discussionStatus, body: 'hi' }] }
    }
    if (text.includes('update content.article_discussions')) {
      if (!updateReturnsRow) return { rows: [] }
      pending.discussionStatus = values[1]
      return { rows: [{ id: DISCUSSION_ID, status: values[1] }] }
    }
    if (text.includes('insert into content.discussion_moderation_actions')) {
      if (failAuditInsert) throw new Error('audit insert failed')
      pending.auditActions.push({ discussionId: values[0], reportId: values[1], action: values[2], actorAddress: values[3] })
      return { rows: [{ id: 'audit-1' }] }
    }
    throw new Error(`unexpected query: ${text}`)
  }

  const db = {
    store,
    queries,
    async query(text, values) {
      return exec(text, values)
    },
    async withTransaction(callback) {
      pending = { discussionStatus: store.discussionStatus, auditActions: [] }
      try {
        const result = await callback({ query: exec })
        store.discussionStatus = pending.discussionStatus
        store.auditActions.push(...pending.auditActions)
        return result
      } catch (error) {
        throw error
      } finally {
        pending = null
      }
    },
  }
  return db
}

describe('moderateDiscussion transactions', () => {
  it('hides a discussion and records the audit action atomically', async () => {
    const db = createFakeDb()
    const service = createDiscussionService(db)
    const result = await service.moderateDiscussion(MODERATOR, DISCUSSION_ID, { action: 'hide', reportId: REPORT_ID })
    assert.equal(result.discussion.status, 'hidden')
    assert.equal(db.store.discussionStatus, 'hidden')
    assert.equal(db.store.auditActions.length, 1)
    assert.equal(db.store.auditActions[0].reportId, REPORT_ID)
    assert.equal(db.store.auditActions[0].action, 'hidden')
    assert.equal(db.store.auditActions[0].actorAddress, MODERATOR)
  })

  it('rejects an invalid report id before mutating the discussion', async () => {
    const db = createFakeDb()
    const service = createDiscussionService(db)
    await assert.rejects(
      () => service.moderateDiscussion(MODERATOR, DISCUSSION_ID, { action: 'hide', reportId: 'not-a-uuid' }),
      (error) => error.status === 400,
    )
    assert.equal(db.store.discussionStatus, 'visible')
    assert.equal(db.store.auditActions.length, 0)
    assert.ok(!db.queries.some((text) => text.includes('update content.article_discussions')))
  })

  it('rejects a report that does not belong to the discussion before mutating', async () => {
    const db = createFakeDb()
    const service = createDiscussionService(db)
    await assert.rejects(
      () => service.moderateDiscussion(MODERATOR, DISCUSSION_ID, { action: 'hide', reportId: OTHER_REPORT_ID }),
      (error) => error.status === 404,
    )
    assert.equal(db.store.discussionStatus, 'visible')
    assert.equal(db.store.auditActions.length, 0)
    assert.ok(!db.queries.some((text) => text.includes('update content.article_discussions')))
  })

  it('rolls back the visibility change when the audit insert fails', async () => {
    const db = createFakeDb({ failAuditInsert: true })
    const service = createDiscussionService(db)
    await assert.rejects(
      () => service.moderateDiscussion(MODERATOR, DISCUSSION_ID, { action: 'hide', reportId: REPORT_ID }),
      /audit insert failed/,
    )
    assert.equal(db.store.discussionStatus, 'visible')
    assert.equal(db.store.auditActions.length, 0)
  })

  it('rejects a concurrent moderation attempt that loses the status race', async () => {
    const db = createFakeDb({ updateReturnsRow: false })
    const service = createDiscussionService(db)
    await assert.rejects(
      () => service.moderateDiscussion(MODERATOR, DISCUSSION_ID, { action: 'hide' }),
      (error) => error.status === 409,
    )
    assert.equal(db.store.auditActions.length, 0)
  })

  it('restores a hidden discussion and records a restored action', async () => {
    const db = createFakeDb()
    db.store.discussionStatus = 'hidden'
    // getDiscussion must reflect the hidden status; the update guard allows
    // hidden -> visible.
    const service = createDiscussionService(db)
    const result = await service.moderateDiscussion(MODERATOR, DISCUSSION_ID, { action: 'restore' })
    assert.equal(result.discussion.status, 'visible')
    assert.equal(db.store.discussionStatus, 'visible')
    assert.equal(db.store.auditActions[0].action, 'restored')
  })
})
