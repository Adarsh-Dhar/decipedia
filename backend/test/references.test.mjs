import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  checkUrl,
  extractReferenceIdentifier,
  isSupportedReference,
  normalizeIsbn,
  referenceResolverUrl,
} from '../src/services/reference-checker.mjs'

// Unit tests for scholarly reference identifiers (DOI/ISBN). No database
// required: the checker is exercised with mocked DNS and HTTP layers.

const PUBLIC_DNS = async () => [{ address: '93.184.216.34', family: 4 }]

describe('reference identifiers', () => {
  it('extracts DOI identifiers from all supported forms', () => {
    for (const [input, value] of [
      ['doi:10.1234/abc', '10.1234/abc'],
      ['DOI: 10.1234/ABC', '10.1234/abc'],
      ['https://doi.org/10.1234/abc', '10.1234/abc'],
      ['https://dx.doi.org/10.1234/abc', '10.1234/abc'],
      ['doi.org/10.1234/abc', '10.1234/abc'],
      ['10.1234/abc', '10.1234/abc'],
    ]) {
      assert.deepEqual(extractReferenceIdentifier(input), { type: 'doi', value }, input)
    }
  })

  it('extracts ISBN identifiers and validates check digits', () => {
    assert.equal(normalizeIsbn('978-0-306-40615-7'), '9780306406157')
    assert.equal(normalizeIsbn('0306406152'), '0306406152')
    assert.equal(normalizeIsbn('9780306406158'), null)
    assert.deepEqual(extractReferenceIdentifier('isbn:9780306406157'), { type: 'isbn', value: '9780306406157' })
    assert.deepEqual(extractReferenceIdentifier('https://isbn.org/isbn/0306406152'), { type: 'isbn', value: '0306406152' })
    assert.equal(extractReferenceIdentifier('isbn:not-an-isbn'), null)
  })

  it('accepts http(s) URLs and scholarly identifiers as references', () => {
    for (const reference of [
      'https://example.com/paper',
      'http://example.com/paper',
      'doi:10.1234/abc',
      '10.1234/abc',
      'doi.org/10.1234/abc',
      'isbn:9780306406157',
      'isbn.org/isbn/0306406152',
    ]) {
      assert.equal(isSupportedReference(reference), true, reference)
    }
    for (const reference of [
      'not a url',
      'ftp://example.com/file',
      'isbn:not-an-isbn',
      'doi:10.123',
      '',
    ]) {
      assert.equal(isSupportedReference(reference), false, reference)
    }
  })

  it('maps identifier references to their public resolver URL', () => {
    assert.equal(referenceResolverUrl('doi:10.1234/abc'), 'https://doi.org/10.1234/abc')
    assert.equal(referenceResolverUrl('10.1234/abc'), 'https://doi.org/10.1234/abc')
    assert.equal(referenceResolverUrl('isbn:9780306406157'), 'https://openlibrary.org/isbn/9780306406157.json')
    assert.equal(referenceResolverUrl('https://example.com/x'), 'https://example.com/x')
    assert.equal(referenceResolverUrl('not a url'), 'not a url')
  })
})

describe('checkUrl identifier resolution', () => {
  it('checks a doi: reference through doi.org and follows to the publisher', async () => {
    const seen = []
    const result = await checkUrl('doi:10.1234/abc', {
      lookupImpl: PUBLIC_DNS,
      requestImpl: async (target) => {
        seen.push(target.url.href)
        if (target.url.hostname === 'doi.org') {
          return { status: 302, headers: { location: 'https://publisher.example/paper' } }
        }
        return { status: 200, headers: {} }
      },
    })
    assert.equal(result.status, 'redirected')
    assert.equal(result.finalUrl, 'https://publisher.example/paper')
    assert.deepEqual(seen, ['https://doi.org/10.1234/abc', 'https://publisher.example/paper'])
  })

  it('checks an isbn: reference against the Open Library record', async () => {
    const result = await checkUrl('isbn:9780306406157', {
      lookupImpl: PUBLIC_DNS,
      requestImpl: async (target) => {
        assert.equal(target.url.href, 'https://openlibrary.org/isbn/9780306406157.json')
        return { status: 200, headers: {} }
      },
    })
    assert.equal(result.status, 'reachable')
    assert.equal(result.httpStatus, 200)
  })

  it('reports a broken status when the resolver cannot find the identifier', async () => {
    const result = await checkUrl('doi:10.9999/missing', {
      lookupImpl: PUBLIC_DNS,
      requestImpl: async () => ({ status: 404, headers: {} }),
    })
    assert.equal(result.status, 'broken')
    assert.equal(result.httpStatus, 404)
  })
})
