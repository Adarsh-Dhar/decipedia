import { createHash, createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto'
import { hashArticleContent } from '../content-hash.mjs'
import { conflict, notFound, serviceUnavailable } from '../http.mjs'
import { iso } from '../http.mjs'
import {
  findAttributionCertificateByRevision,
  getAttributionCertificate,
  getCertificateRevision,
  getProvenanceRevisionBySlugAndId,
  getRevisionAttribution,
  insertAttributionCertificate,
  listProposalReviewersForRevision,
  listPublicationIntentsForArticle,
  listRevisionContributorCredits,
} from '../repositories/provenance-repository.mjs'

// Attribution certificates: a deterministic, Ed25519-signed statement that a
// verified article revision was produced by specific contributors. The
// signature covers the canonical JSON payload (everything except
// certificateId and signature). Anyone can fetch the public key from
// /.well-known/decipedia-attribution-keys.json and verify offline.
//
// Honest scope: Gno commits to the revision author/merger and the reviewHash.
// Reviewer identities are Decipedia-issued off-chain editorial evidence
// anchored by that review commitment — they are labelled 'offchain' and must
// not be presented as individually recorded on-chain.

export const CERTIFICATE_SCHEMA = 'decipedia-attribution-v1'
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

function sha256Hex(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function canonicalJson(value) {
  return JSON.stringify(value)
}

function loadPrivateKey(raw) {
  const value = String(raw || '').trim()
  if (!value) return null
  if (value.includes('BEGIN')) return createPrivateKey(value)
  const seed = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : null
  if (!seed) throw new Error('ATTRIBUTION_CERT_PRIVATE_KEY must be a PEM key or 64 hex chars (32-byte seed).')
  return createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: 'der', type: 'pkcs8' })
}

function loadPublicKey(raw, privateKey) {
  const value = String(raw || '').trim()
  if (value) {
    if (value.includes('BEGIN')) return createPublicKey(value)
    if (/^[0-9a-f]{64}$/i.test(value)) {
      return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(value, 'hex')]), format: 'der', type: 'spki' })
    }
    throw new Error('ATTRIBUTION_CERT_PUBLIC_KEY must be a PEM key or 64 hex chars (32-byte public key).')
  }
  if (privateKey) return createPublicKey(privateKey)
  return null
}

function publicKeyRawHex(publicKey) {
  const der = publicKey.export({ format: 'der', type: 'spki' })
  return der.subarray(der.length - 32).toString('hex')
}

const ROLE_MAP = { proposer: 'original-author', collaborator: 'revision-contributor', merger: 'merger' }

function attributionEntry(role, username, evidence) {
  return username ? { role, username, evidence } : null
}

function buildPayload({ revision, articleSlug, attributions, provenance }) {
  return {
    schema: CERTIFICATE_SCHEMA,
    article: { slug: articleSlug, title: revision.title },
    revision: {
      id: revision.id,
      number: revision.revisionNumber,
      contentHash: revision.contentHash,
      transactionHash: revision.transactionHash || null,
    },
    attributions,
    provenance,
    issuedAt: new Date().toISOString(),
  }
}

function assembleCertificate(row) {
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload
  return {
    ...payload,
    certificateId: row.certificateId,
    signature: { algorithm: 'Ed25519', keyId: row.keyId, value: row.signature },
  }
}

export function createAttributionCertificateService(db, {
  chainId = null,
  realmPath = null,
  privateKey: privateKeyRaw = process.env.ATTRIBUTION_CERT_PRIVATE_KEY || null,
  publicKey: publicKeyRaw = process.env.ATTRIBUTION_CERT_PUBLIC_KEY || null,
  keyId = process.env.ATTRIBUTION_CERT_KEY_ID || 'decipedia-2026',
} = {}) {
  let privateKey = null
  let publicKey = null
  let keyError = null
  try {
    privateKey = loadPrivateKey(privateKeyRaw)
    publicKey = loadPublicKey(publicKeyRaw, privateKey)
  } catch (error) {
    keyError = error
  }

  function requireSigningKey() {
    if (keyError) throw serviceUnavailable('The attribution certificate signing key is misconfigured.')
    if (!privateKey) throw serviceUnavailable('Attribution certificates are not configured on this deployment.')
    return privateKey
  }

  async function gatherAttributions(revision) {
    const [credits, reviewers, attribution] = await Promise.all([
      listRevisionContributorCredits(db, revision.id),
      listProposalReviewersForRevision(db, revision.id),
      getRevisionAttribution(db, revision.id),
    ])
    const seen = new Set()
    const attributions = []
    const push = (entry) => {
      if (!entry) return
      const key = `${entry.role}:${entry.username}`
      if (seen.has(key)) return
      seen.add(key)
      attributions.push(entry)
    }

    // The on-chain revision author is always credited.
    push(attributionEntry('author', revision.authorUsername, 'onchain'))
    for (const credit of credits) {
      push(attributionEntry(ROLE_MAP[credit.role] || credit.role, credit.username, 'onchain'))
    }
    // Fallback for revisions merged before revision_contributors existed:
    // revision_attributions still records the proposer and merger.
    if (attribution) {
      push(attributionEntry('original-author', attribution.proposerUsername, 'onchain'))
      push(attributionEntry('merger', attribution.mergerUsername, 'onchain'))
    }
    for (const reviewer of reviewers) {
      push(attributionEntry('reviewer', reviewer.username, 'offchain'))
    }
    attributions.sort((a, b) => a.role.localeCompare(b.role) || a.username.localeCompare(b.username))
    return { attributions, reviewHash: attribution?.reviewHash || null }
  }

  async function provenanceFor(revision, reviewHash) {
    const intents = await listPublicationIntentsForArticle(db, revision.articleId)
    const intent = intents.find((item) => item.revisionId === revision.id && item.transactionHash) || intents.find((item) => item.revisionId === revision.id) || null
    return {
      chainId: intent?.chainId || chainId,
      realmPath: intent?.realmPath || realmPath,
      transactionHash: revision.transactionHash || intent?.transactionHash || null,
      reviewHash,
    }
  }

  async function issue({ slug, revisionId }) {
    const key = requireSigningKey()
    const revision = slug
      ? await getProvenanceRevisionBySlugAndId(db, slug, revisionId)
      : await getCertificateRevision(db, revisionId)
    if (!revision) throw notFound('The requested revision does not exist.')
    if (revision.verificationStatus !== 'verified') {
      throw conflict('Only verified revisions can be certified.')
    }
    const recomputed = hashArticleContent({
      title: revision.title,
      summary: revision.summary || '',
      topic: revision.topic || '',
      tags: revision.tags || [],
      content: revision.content,
      references: revision.referenceUrls || [],
    })
    if (!revision.contentHash || recomputed !== revision.contentHash) {
      throw conflict('The revision content hash does not match its stored snapshot.')
    }

    const { attributions, reviewHash } = await gatherAttributions(revision)
    const provenance = await provenanceFor(revision, reviewHash)
    const payload = buildPayload({ revision, articleSlug: revision.articleSlug, attributions, provenance })
    const canonical = canonicalJson(payload)
    const certificateId = `sha256-${sha256Hex(canonical)}`
    const signature = cryptoSign(null, Buffer.from(canonical, 'utf8'), key).toString('hex')

    await insertAttributionCertificate(db, {
      certificateId,
      revisionId: revision.id,
      articleId: revision.articleId,
      payload,
      signature,
      keyId,
    })
    const stored = await getAttributionCertificate(db, certificateId)
    return assembleCertificate(stored || { certificateId, payload, signature, keyId })
  }

  return {
    config: { keyId, chainId, realmPath },

    // Public: the verification key(s) third parties need to check signatures.
    publicKeys() {
      if (!publicKey) return { keys: [] }
      return {
        keys: [{
          keyId,
          algorithm: 'Ed25519',
          publicKey: publicKeyRawHex(publicKey),
          publicKeyPem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
        }],
      }
    },

    issueForSlugRevision: (slug, revisionId) => issue({ slug, revisionId }),
    issueForRevisionId: (revisionId) => issue({ revisionId }),

    async getByCertificateId(certificateId) {
      const raw = String(certificateId || '')
      if (!/^sha256-[0-9a-f]{64}$/.test(raw)) throw notFound('The requested certificate does not exist.')
      const row = await getAttributionCertificate(db, raw)
      if (!row) throw notFound('The requested certificate does not exist.')
      return assembleCertificate(row)
    },

    async getForRevision(revisionId) {
      const row = await findAttributionCertificateByRevision(db, revisionId)
      return row ? assembleCertificate(row) : null
    },

    // Recomputes every check a third party can perform: canonical id, Ed25519
    // signature, on-chain revision facts, content hash and review commitment.
    async verify(input) {
      const certificate = input?.certificate && typeof input.certificate === 'object' ? input.certificate : input
      const checks = {
        schema: certificate?.schema === CERTIFICATE_SCHEMA,
        certificateId: false,
        signature: false,
        revision: false,
        contentHash: false,
        transaction: null,
        chain: null,
        reviewCommitment: null,
      }
      if (!checks.schema || !certificate || typeof certificate !== 'object') {
        return { valid: false, checks }
      }
      const { certificateId, signature, ...rest } = certificate
      const canonical = canonicalJson(rest)
      const expectedId = `sha256-${sha256Hex(canonical)}`
      checks.certificateId = certificateId === expectedId

      const sig = signature && typeof signature === 'object' ? signature : null
      checks.signature = Boolean(
        sig && sig.algorithm === 'Ed25519' && publicKey
        && cryptoVerify(null, Buffer.from(canonical, 'utf8'), publicKey, Buffer.from(String(sig.value || ''), 'hex')),
      )

      const revisionId = certificate.revision?.id
      let revision = null
      if (typeof revisionId === 'string' && /^[0-9a-f-]{36}$/i.test(revisionId)) {
        revision = await getCertificateRevision(db, revisionId)
      }
      checks.revision = Boolean(
        revision && revision.verificationStatus === 'verified'
        && revision.revisionNumber === certificate.revision?.number
        && (revision.transactionHash || null) === (certificate.revision?.transactionHash ?? null),
      )
      if (revision) {
        const recomputed = hashArticleContent({
          title: revision.title,
          summary: revision.summary || '',
          topic: revision.topic || '',
          tags: revision.tags || [],
          content: revision.content,
          references: revision.referenceUrls || [],
        })
        checks.contentHash = recomputed === revision.contentHash && revision.contentHash === certificate.revision?.contentHash
        const intents = await listPublicationIntentsForArticle(db, revision.articleId)
        const intent = intents.find((item) => item.revisionId === revision.id) || null
        checks.transaction = certificate.revision?.transactionHash
          ? certificate.revision.transactionHash === (revision.transactionHash || intent?.transactionHash || null)
          : null
        checks.chain = certificate.provenance?.chainId && (chainId || intent?.chainId)
          ? certificate.provenance.chainId === (intent?.chainId || chainId)
            && certificate.provenance.realmPath === (intent?.realmPath || realmPath)
          : null
        const attribution = await getRevisionAttribution(db, revision.id)
        checks.reviewCommitment = certificate.provenance?.reviewHash
          ? certificate.provenance.reviewHash === (attribution?.reviewHash || null)
          : attribution?.reviewHash ? false : null
      }
      const values = Object.values(checks).filter((value) => value !== null)
      return { valid: values.every(Boolean), checks }
    },
  }
}
