import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { canonicalizeArticleContent, hashArticleContent, CONTENT_HASH_VERSION } from '../src/content-hash.mjs'

const base = {
  title: 'Hello',
  summary: 'Summary',
  topic: 'Cryptography',
  tags: ['b', 'a'],
  content: 'Line one\r\nLine two',
  references: ['https://b.example', 'https://a.example'],
}

describe('canonical content hashing (v1)', () => {
  it('is deterministic and produces a sha256 hex digest', () => {
    const hash = hashArticleContent(base)
    assert.match(hash, /^[0-9a-f]{64}$/)
    assert.equal(hashArticleContent(base), hash)
    assert.equal(CONTENT_HASH_VERSION, 'decipedia-content-hash/v1')
  })

  it('normalizes line endings, trims, sorts and dedupes lists', () => {
    const variant = {
      title: '  Hello  ',
      summary: 'Summary',
      topic: 'Cryptography',
      tags: ['a', 'b', 'a'],
      content: 'Line one\nLine two',
      references: ['https://a.example', 'https://b.example', 'https://a.example'],
    }
    assert.equal(hashArticleContent(variant), hashArticleContent(base))
    const canonical = canonicalizeArticleContent(base)
    assert.deepEqual(canonical.tags, ['a', 'b'])
    assert.deepEqual(canonical.references, ['https://a.example', 'https://b.example'])
    assert.equal(canonical.content, 'Line one\nLine two')
  })

  it('normalizes unicode to NFC before hashing', () => {
    const decomposed = { ...base, title: 'Cafe\u0301', content: 'nai\u0308ve' }
    const composed = { ...base, title: 'Café', content: 'naïve' }
    assert.equal(hashArticleContent(decomposed), hashArticleContent(composed))
  })

  it('changes when content changes', () => {
    assert.notEqual(hashArticleContent({ ...base, content: 'Different' }), hashArticleContent(base))
    assert.notEqual(hashArticleContent({ ...base, title: 'Other' }), hashArticleContent(base))
  })
})
