import { getArticleBySlug } from '../repositories/article-repository.mjs'
import {
  listProvenanceRevisions,
  listPublicationIntentsForArticle,
  listReviewsForArticle,
} from '../repositories/provenance-repository.mjs'
import { hashArticleContent, CONTENT_HASH_VERSION } from '../content-hash.mjs'
import { notFound } from '../http.mjs'
import { iso } from '../http.mjs'

// Provenance view: a self-contained, re-verifiable record of how an article's
// revisions were produced. Anyone can recompute each contentHash from the
// stored snapshot fields and check that previousContentHash links form an
// unbroken chain — the JSON response is the exportable proof bundle.

function explorerUrlFor(template, transactionHash, chainId) {
  if (!template || !transactionHash) return null
  return template
    .replaceAll('{hash}', transactionHash)
    .replaceAll('{tx}', transactionHash)
    .replaceAll('{chain}', chainId || '')
}

function toIso(value) {
  return value ? iso(value) : null
}

export function createProvenanceService(db, { explorerTransactionUrl = null } = {}) {
  return {
    async getBySlug(slug) {
      const article = await getArticleBySlug(db, slug)
      if (!article) throw notFound('The requested article does not exist.')

      const [revisions, intents, reviews] = await Promise.all([
        listProvenanceRevisions(db, article.id),
        listPublicationIntentsForArticle(db, article.id),
        listReviewsForArticle(db, article.id),
      ])

      const reviewsByRevision = new Map()
      for (const review of reviews) {
        const list = reviewsByRevision.get(review.revisionId) || []
        list.push({
          verdict: review.verdict,
          summary: review.summary,
          createdAt: toIso(review.createdAt),
          reviewer: review.reviewerUsername
            ? { username: review.reviewerUsername, name: review.reviewerName }
            : null,
        })
        reviewsByRevision.set(review.revisionId, list)
      }

      const intentsByRevision = new Map()
      for (const intent of intents) {
        if (!intent.revisionId) continue
        intentsByRevision.set(intent.revisionId, {
          id: intent.id,
          kind: intent.kind,
          status: intent.status,
          failureReason: intent.failureReason,
          transactionHash: intent.transactionHash,
          chainId: intent.chainId,
          realmPath: intent.realmPath,
          expectedWalletAddress: intent.expectedWalletAddress,
          explorerUrl: explorerUrlFor(explorerTransactionUrl, intent.transactionHash, intent.chainId),
          createdAt: toIso(intent.createdAt),
          updatedAt: toIso(intent.updatedAt),
        })
      }

      // Recompute each stored content hash from the immutable snapshot and
      // verify the previousContentHash chain links revision N to N-1.
      let chainIntact = true
      let firstChainBreak = null
      let previousHash = null
      const revisionItems = revisions.map((row) => {
        const recomputed = hashArticleContent({
          title: row.title,
          summary: row.summary,
          topic: row.topic || '',
          tags: row.tags || [],
          content: row.content,
          references: row.referenceUrls || [],
        })
        const hashValid = row.contentHash ? recomputed === row.contentHash : null
        const linksToPrevious = row.revisionNumber === 1
          ? row.previousContentHash === null || row.previousContentHash === undefined
          : row.previousContentHash === previousHash
        if (row.revisionNumber !== 1 && !linksToPrevious && chainIntact) {
          chainIntact = false
          firstChainBreak = row.revisionNumber
        }
        previousHash = row.contentHash
        return {
          id: row.id,
          number: row.revisionNumber,
          author: row.authorUsername
            ? {
                username: row.authorUsername,
                name: row.authorName,
                walletAddress: row.authorWalletAddress,
              }
            : null,
          createdAt: toIso(row.createdAt),
          summary: row.revisionSummary,
          // 'onchain' means a realm transaction confirmed this revision;
          // 'editorial' covers imported/draft-pipeline content that was never
          // submitted on-chain and must be labelled as unverified.
          provenance: row.transactionHash || row.verificationStatus === 'verified' ? 'onchain' : 'editorial',
          verificationStatus: row.verificationStatus,
          transactionHash: row.transactionHash,
          contentHash: row.contentHash,
          recomputedContentHash: recomputed,
          contentHashValid: hashValid,
          previousContentHash: row.previousContentHash,
          chainLinkValid: row.revisionNumber === 1 ? null : linksToPrevious,
          publication: intentsByRevision.get(row.id) || null,
          reviews: reviewsByRevision.get(row.id) || [],
        }
      })

      return {
        articleSlug: article.slug,
        contentHashVersion: CONTENT_HASH_VERSION,
        generatedAt: new Date().toISOString(),
        revisionCount: revisionItems.length,
        chain: {
          intact: chainIntact,
          firstBreakAtRevision: firstChainBreak,
        },
        revisions: revisionItems,
      }
    },
  }
}
