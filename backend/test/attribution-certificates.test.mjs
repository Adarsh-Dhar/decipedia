import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { describe, it } from 'node:test'
import { hashArticleContent } from '../src/content-hash.mjs'
import { createAttributionCertificateService } from '../src/services/attribution-certificate-service.mjs'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const PRIVATE_PEM = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
const PUBLIC_DER = publicKey.export({ format: 'der', type: 'spki' })
const PUBLIC_RAW = PUBLIC_DER.subarray(PUBLIC_DER.length - 32).toString('hex')

const REVISION_ID = '123e4567-e89b-42d3-a456-426614174000'
const ARTICLE_ID = '123e4567-e89b-42d3-a456-426614174001'
const CONTENT_HASH = hashArticleContent({
  title: 'Cert Article', summary: 'A certified summary.', topic: 'Testing',
  tags: ['a'], content: 'Certified body.', references: ['https://example.com/x'],
})

function revisionRow(overrides = {}) {
  return {
    id: REVISION_ID, articleId: ARTICLE_ID, articleSlug: 'cert-article', revisionNumber: 2,
    title: 'Cert Article', summary: 'A certified summary.', topic: 'Testing',
    tags: ['a'], content: 'Certified body.', referenceUrls: ['https://example.com/x'],
    contentHash: CONTENT_HASH, previousContentHash: 'prev', transactionHash: 'TXHASH1',
    verificationStatus: 'verified', createdAt: new Date('2026-01-01T00:00:00Z'),
    authorUsername: 'author', authorName: 'Author', authorWalletAddress: 'g1author',
    ...overrides,
  }
}

// Minimal fake db: routes each repository query by its SQL signature.
function fakeDb({ revision = revisionRow(), stored = new Map() } = {}) {
  return {
    async query(text, values = []) {
      if (text.includes('from content.article_revisions rv')) {
        return { rows: revision ? [revision] : [], rowCount: revision ? 1 : 0 }
      }
      if (text.includes('from content.revision_contributors')) {
        return { rows: [
          { username: 'author', name: 'Author', role: 'proposer' },
          { username: 'editor', name: 'Editor', role: 'collaborator' },
          { username: 'owner', name: 'Owner', role: 'merger' },
        ] }
      }
      if (text.includes('join content.proposal_reviews')) {
        return { rows: [{ username: 'reviewer', name: 'Reviewer' }] }
      }
      if (text.includes('from content.revision_attributions ra')) {
        return { rows: [{ proposalId: 'p1', reviewHash: 'ab'.repeat(32), proposerUsername: 'author', mergerUsername: 'owner' }] }
      }
      if (text.includes('from content.publication_intents')) {
        return { rows: [{ revisionId: REVISION_ID, transactionHash: 'TXHASH1', chainId: 'onyx-1', realmPath: 'gno.land/r/dev/articles' }] }
      }
      if (text.trimStart().startsWith('insert into content.attribution_certificates')) {
        const [certificateId, , , payload, signature, keyId] = values
        stored.set(certificateId, { certificateId, revisionId: values[1], articleId: values[2], payload: JSON.parse(payload), signature, keyId, createdAt: new Date() })
        return { rows: [{ certificateId }] }
      }
      if (text.includes('from content.attribution_certificates')) {
        const row = stored.get(values[0])
        return { rows: row ? [row] : [] }
      }
      throw new Error(`unexpected query: ${text.slice(0, 80)}`)
    },
  }
}

function makeService(db, overrides = {}) {
  return createAttributionCertificateService(db, {
    chainId: 'onyx-1', realmPath: 'gno.land/r/dev/articles',
    privateKey: PRIVATE_PEM, publicKey: PUBLIC_RAW, keyId: 'test-key-1',
    ...overrides,
  })
}

describe('attribution certificate service', () => {
  it('issues a signed certificate and serves the public key', async () => {
    const db = fakeDb()
    const service = makeService(db)
    const certificate = await service.issueForSlugRevision('cert-article', REVISION_ID)

    assert.equal(certificate.schema, 'decipedia-attribution-v1')
    assert.match(certificate.certificateId, /^sha256-[0-9a-f]{64}$/)
    assert.equal(certificate.article.slug, 'cert-article')
    assert.equal(certificate.revision.id, REVISION_ID)
    assert.equal(certificate.revision.contentHash, CONTENT_HASH)
    assert.equal(certificate.revision.transactionHash, 'TXHASH1')
    assert.equal(certificate.provenance.chainId, 'onyx-1')
    assert.equal(certificate.provenance.reviewHash, 'ab'.repeat(32))

    const roles = certificate.attributions.map((entry) => `${entry.role}:${entry.username}:${entry.evidence}`)
    assert.ok(roles.includes('author:author:onchain'))
    assert.ok(roles.includes('original-author:author:onchain'))
    assert.ok(roles.includes('revision-contributor:editor:onchain'))
    assert.ok(roles.includes('merger:owner:onchain'))
    assert.ok(roles.includes('reviewer:reviewer:offchain'))

    assert.deepEqual(service.publicKeys().keys[0].keyId, 'test-key-1')
    assert.equal(service.publicKeys().keys[0].algorithm, 'Ed25519')

    const fetched = await service.getByCertificateId(certificate.certificateId)
    assert.equal(fetched.certificateId, certificate.certificateId)
  })

  it('verify accepts an untampered certificate', async () => {
    const service = makeService(fakeDb())
    const certificate = await service.issueForSlugRevision('cert-article', REVISION_ID)
    const result = await service.verify({ certificate })
    assert.equal(result.valid, true)
    assert.equal(result.checks.signature, true)
    assert.equal(result.checks.certificateId, true)
    assert.equal(result.checks.contentHash, true)
  })

  it('verify rejects tampering with content or attribution', async () => {
    const service = makeService(fakeDb())
    const certificate = await service.issueForSlugRevision('cert-article', REVISION_ID)
    const tampered = structuredClone(certificate)
    tampered.revision.contentHash = 'ff'.repeat(32)
    const result = await service.verify({ certificate: tampered })
    assert.equal(result.valid, false)
    assert.equal(result.checks.certificateId, false)
    assert.equal(result.checks.contentHash, false)
  })

  it('verify rejects a wrong signature', async () => {
    const service = makeService(fakeDb())
    const certificate = await service.issueForSlugRevision('cert-article', REVISION_ID)
    const forged = structuredClone(certificate)
    forged.signature = { ...forged.signature, value: '00'.repeat(64) }
    const result = await service.verify({ certificate: forged })
    assert.equal(result.checks.signature, false)
    assert.equal(result.valid, false)
  })

  it('refuses to certify unverified revisions and hash mismatches', async () => {
    const unverified = makeService(fakeDb({ revision: revisionRow({ verificationStatus: 'pending' }) }))
    await assert.rejects(unverified.issueForSlugRevision('cert-article', REVISION_ID), (error) => error.status === 409)

    const badHash = makeService(fakeDb({ revision: revisionRow({ contentHash: 'cd'.repeat(32) }) }))
    await assert.rejects(badHash.issueForSlugRevision('cert-article', REVISION_ID), (error) => error.status === 409)

    const missing = makeService(fakeDb({ revision: null }))
    await assert.rejects(missing.issueForSlugRevision('cert-article', REVISION_ID), (error) => error.status === 404)
  })

  it('reports unavailable when no signing key is configured', async () => {
    const service = createAttributionCertificateService(fakeDb(), { privateKey: null, publicKey: null })
    await assert.rejects(service.issueForSlugRevision('cert-article', REVISION_ID), (error) => error.status === 503)
    assert.deepEqual(service.publicKeys(), { keys: [] })
  })
})
