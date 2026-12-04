import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeCursor, encodeCursor } from '../src/pagination/cursor.mjs'
import { HttpError } from '../src/http.mjs'

describe('opaque pagination cursors', () => {
  it('round-trips a payload', () => {
    const cursor = encodeCursor({ k: 'articles', sort: 'updated', v: '2026-12-05 10:00:00+00', id: '83e5f63c-0f86-4f86-9da3-33f0e6ba4559' })
    assert.equal(typeof cursor, 'string')
    assert.ok(!cursor.includes('{'))
    const decoded = decodeCursor(cursor, 'articles')
    assert.equal(decoded.k, 'articles')
    assert.equal(decoded.sort, 'updated')
    assert.equal(decoded.v, '2026-12-05 10:00:00+00')
  })

  it('returns null for empty input', () => {
    assert.equal(decodeCursor(null, 'articles'), null)
    assert.equal(decodeCursor('', 'articles'), null)
    assert.equal(decodeCursor(undefined, 'articles'), null)
  })

  it('rejects malformed, wrong-version, and wrong-kind cursors', () => {
    for (const bad of ['!!!', Buffer.from('{"v":2,"k":"articles"}').toString('base64url'), Buffer.from('not json').toString('base64url'), Buffer.from('{"v":1,"k":"topics"}').toString('base64url')]) {
      assert.throws(() => decodeCursor(bad, 'articles'), (error) => error instanceof HttpError && error.status === 400)
    }
  })

  it('rejects overlong cursors', () => {
    assert.throws(() => decodeCursor('a'.repeat(2049), 'articles'), HttpError)
  })
})
