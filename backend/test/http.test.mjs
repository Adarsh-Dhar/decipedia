import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseLimit, optionalParam, isValidSlug, readingTimeMinutes, HttpError } from '../src/http.mjs'

const params = (query) => new URLSearchParams(query)

describe('request parameter helpers', () => {
  it('parses limits with bounds', () => {
    assert.equal(parseLimit(params('')), 20)
    assert.equal(parseLimit(params('limit=5')), 5)
    assert.equal(parseLimit(params('limit=100')), 100)
    assert.throws(() => parseLimit(params('limit=0')), HttpError)
    assert.throws(() => parseLimit(params('limit=101')), HttpError)
    assert.throws(() => parseLimit(params('limit=abc')), HttpError)
  })

  it('trims optional params and enforces max length', () => {
    assert.equal(optionalParam(params('q=%20hi%20'), 'q'), 'hi')
    assert.equal(optionalParam(params(''), 'q'), undefined)
    assert.throws(() => optionalParam(params(`q=${'x'.repeat(201)}`), 'q'), HttpError)
  })

  it('validates slugs', () => {
    assert.ok(isValidSlug('understanding-cryptography'))
    assert.ok(isValidSlug('a'))
    assert.ok(!isValidSlug('Has Spaces'))
    assert.ok(!isValidSlug('-leading'))
    assert.ok(!isValidSlug('trailing-'))
    assert.ok(!isValidSlug(''))
  })

  it('computes reading time at ~220 words per minute', () => {
    assert.equal(readingTimeMinutes(''), 1)
    assert.equal(readingTimeMinutes('word '.repeat(220)), 1)
    assert.equal(readingTimeMinutes('word '.repeat(221)), 2)
  })
})
