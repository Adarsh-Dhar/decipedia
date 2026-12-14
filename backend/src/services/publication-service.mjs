import { badRequest, conflict, forbidden, isValidSlug, notFound } from '../http.mjs'
import { hashArticleContent } from '../content-hash.mjs'
import { normalizeWalletAddress } from '../repositories/contributor-repository.mjs'
import {
  createPublicationIntent,
  findPublicationIntentByIdempotencyKey,
  getOwnedPublicationIntent,
  markPublicationIntentExpired,
  submitPublicationIntent,
  updatePublicationIntentExpectedWallet,
} from '../repositories/publication-repository.mjs'
import { findTopicBySlugOrName } from '../repositories/topic-repository.mjs'
import { getArticlePublisherWallet } from '../repositories/ownership-repository.mjs'
import { getArticleBySlug } from '../repositories/article-repository.mjs'
import { getProposal } from '../repositories/proposal-repository.mjs'
import { isSupportedReference } from './reference-checker.mjs'

const ARTICLE_KINDS = new Set(['article-create', 'article-revision', 'proposal-merge', 'article-fork'])
const INTENT_TTL_MS = 15 * 60 * 1000
const MAX_CONTENT_CHARS = 200_000

function cleanString(value, field, { required = false, max = 1000, maxBytes = null } = {}) {
  if (value === undefined || value === null) {
    if (required) throw badRequest(`${field} is required.`)
    return ''
  }
  if (typeof value !== 'string') throw badRequest(`${field} must be a string.`)
  const normalized = value.trim().normalize('NFC')
  if (required && !normalized) throw badRequest(`${field} is required.`)
  if (normalized.length > max) throw badRequest(`${field} must be ${max} characters or fewer.`)
  if (maxBytes !== null && Buffer.byteLength(normalized, 'utf8') > maxBytes) {
    throw badRequest(`${field} must be ${maxBytes} UTF-8 bytes or fewer.`)
  }
  return normalized
}

function cleanList(value, field, { maxItems = 30, maxLength = 80, reference = false } = {}) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw badRequest(`${field} must be an array.`)
  if (value.length > maxItems) throw badRequest(`${field} must contain at most ${maxItems} items.`)
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') throw badRequest(`${field} entries must be strings.`)
    const normalized = item.trim().normalize('NFC')
    if (!normalized) continue
    if (normalized.includes(',')) throw badRequest(`${field} entries cannot contain commas.`)
    if (normalized.length > maxLength) throw badRequest(`${field} entries must be ${maxLength} characters or fewer.`)
    if (reference && !isSupportedReference(normalized)) {
      throw badRequest(`${field} entries must be valid HTTP(S) URLs or DOI/ISBN identifiers.`)
    }
    out.push(normalized)
  }
  return out
}

function normalizeList(values) {
  return [...new Set(values.map((value) => value.trim().normalize('NFC')).filter(Boolean))]
}

function sortUtf16(values) {
  return [...values].sort()
}

function slugifyTitle(title) {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '')
  return slug || 'article'
}

function assertSlug(slug) {
  if (!isValidSlug(slug)) throw badRequest('articleSlug must be a lowercase URL-safe slug.')
  return slug
}

async function slugExists(db, slug) {
  const article = await db.query(`select 1 from content.articles where slug = $1 limit 1`, [slug])
  if (article.rows.length) return true
  const intent = await db.query(
    `select 1 from content.publication_intents
      where slug = $1 and status in ('awaiting-wallet', 'submitted', 'indexing')
      limit 1`,
    [slug],
  )
  return intent.rows.length > 0
}

async function allocateCreateSlug(db, title) {
  const base = slugifyTitle(title)
  for (let index = 0; index < 100; index += 1) {
    const candidate = index === 0 ? base : `${base}-${index + 1}`
    if (!await slugExists(db, candidate)) return candidate
  }
  throw conflict('Could not allocate a unique article slug.')
}

async function articlePublicationContext(db, slug) {
  const result = await db.query(
    `select a.id, a.status, r.revision_number as "currentRevisionNumber", r.content_hash as "currentContentHash"
       from content.articles a
       join content.article_revisions r on r.id = a.current_revision_id
      where a.slug = $1
      limit 1`,
    [slug],
  )
  return result.rows[0] || null
}

export function preparedResponse(intent, config) {
  const snapshot = intent.snapshot || {}
  return {
    publicationId: intent.id,
    status: 'awaiting-wallet',
    contentHash: intent.contentHash,
    expectedWalletAddress: intent.expectedWalletAddress,
    transaction: {
      chainId: intent.chainId,
      rpcUrl: config.rpcUrl,
      realmPath: intent.realmPath,
      functionName: snapshot.functionName || 'PublishArticle',
      args: snapshot.args || [],
      memo: `Decipedia:publication-${intent.id}`,
    },
    expiresAt: new Date(intent.expiresAt).toISOString(),
  }
}

function statusResponse(intent, { verificationStatus = null, explorerUrl = null } = {}) {
  return {
    publicationId: intent.id,
    status: intent.status,
    contentHash: intent.contentHash,
    transactionHash: intent.transactionHash || null,
    articleSlug: intent.slug || null,
    revisionId: intent.revisionId || null,
    verificationStatus,
    explorerUrl,
    failureCode: intent.status === 'failed' ? 'PUBLICATION_FAILED' : null,
    failureMessage: intent.failureReason || null,
    updatedAt: new Date(intent.updatedAt).toISOString(),
  }
}

function isExpired(intent) {
  return intent.status === 'awaiting-wallet' && new Date(intent.expiresAt).getTime() <= Date.now()
}

async function verificationStatusForRevision(db, revisionId) {
  if (!revisionId) return null
  const result = await db.query(
    `select verification_status as "verificationStatus" from content.article_revisions where id = $1::uuid limit 1`,
    [revisionId],
  )
  return result.rows[0]?.verificationStatus || null
}

function assertTransactionHash(value) {
  if (typeof value !== 'string') throw badRequest('transactionHash is required.')
  const hash = value.trim()
  if (!hash || hash.length > 200 || /\s/.test(hash)) throw badRequest('transactionHash is invalid.')
  return hash
}

export function createPublicationService(db, config = {}) {
  const chainId = config.chainId || process.env.GNO_CHAIN_ID || ''
  const rpcUrl = config.rpcUrl || process.env.GNO_RPC_URL || ''
  const realmPath = config.realmPath || process.env.GNO_REALM_PATH || process.env.GNO_ARTICLE_REALM || ''
  const publicationConfig = { chainId, rpcUrl, realmPath }
  if (!chainId || !rpcUrl || !realmPath) {
    throw new Error('Publication configuration requires GNO_CHAIN_ID, GNO_RPC_URL and GNO_REALM_PATH/GNO_ARTICLE_REALM.')
  }

  async function run(callback) {
    if (typeof db.withTransaction === 'function') return db.withTransaction(callback)
    return callback(db)
  }

  // Merges an approved edit proposal: the signer must be the article owner
  // (granted editors are authorized on-chain by the realm; off-chain we only
  // know the owner wallet, so editor merges are prepared by the owner flow
  // once editor wallets are tracked). The prepared transaction calls
  // PublishReviewedRevision with the proposer address and the review-bundle
  // commitment; the indexer records revision_attributions on confirmation.
  async function prepareProposalMerge({ userId, contributorRow, walletAddress, input }) {
    const proposalId = cleanString(input.proposalId, 'proposalId', { required: true, max: 64 })
    const idempotencyKey = cleanString(input.idempotencyKey, 'idempotencyKey', { required: true, max: 160 })
    if (idempotencyKey.length < 8) throw badRequest('idempotencyKey must be at least 8 characters.')

    const proposal = await getProposal(db, proposalId)
    if (!proposal) throw notFound('The requested proposal does not exist.')
    if (proposal.status !== 'approved') {
      throw conflict(`Only an approved proposal can be merged (status: ${proposal.status}).`)
    }
    const article = await getArticleBySlug(db, proposal.articleSlug)
    if (!article || !article.revisionId) throw notFound('The requested article does not exist.')
    if (proposal.baseRevisionId !== article.revisionId) {
      throw conflict('The proposal is stale: the article has a newer revision.')
    }

    const creatorWallet = await getArticlePublisherWallet(db, article.slug, article.id)
    if (!creatorWallet || normalizeWalletAddress(creatorWallet) !== walletAddress) {
      throw forbidden('Only the article owner may merge a proposal.')
    }

    const proposerWallet = normalizeWalletAddress(proposal.proposerAddress)
    if (!proposerWallet) throw badRequest('The proposer has no wallet address to attribute the merge to.')
    if (!proposal.reviewHash) throw conflict('The proposal is missing its review commitment.')

    const topic = await findTopicBySlugOrName(db, proposal.topic)
    const topicName = (topic?.name || proposal.topic).normalize('NFC')
    const tags = normalizeList(proposal.tags || [])
    const references = normalizeList(proposal.referenceUrls || [])
    const contentHash = hashArticleContent({
      title: proposal.title,
      summary: proposal.summary,
      topic: topicName,
      tags,
      content: proposal.content,
      references,
    })
    const revisionSummary = cleanString(input.revisionSummary, 'revisionSummary', { required: false, max: 500 })
      || `Merged community proposal: ${proposal.title}`.slice(0, 500)

    const tagsArg = sortUtf16(tags).join(',')
    const referencesArg = sortUtf16(references).join(',')
    const args = [article.slug, proposal.title, proposal.summary, topicName, tagsArg, referencesArg, proposal.content, proposerWallet, proposal.reviewHash]
    const expectedRevisionNumber = Number(article.revisionNumber) + 1
    const expectedPreviousHash = article.contentHash || null
    const snapshot = {
      kind: 'proposal-merge',
      article: {
        title: proposal.title,
        summary: proposal.summary,
        topic: topicName,
        tags,
        content: proposal.content,
        references,
      },
      revisionSummary,
      topicId: topic?.id || null,
      expectedRevisionNumber,
      expectedPreviousHash,
      functionName: 'PublishReviewedRevision',
      proposerWallet,
      reviewHash: proposal.reviewHash,
      proposalId: proposal.id,
      proposerContributorId: proposal.proposerId,
      args,
    }
    const expiresAt = new Date(Date.now() + INTENT_TTL_MS)

    return run(async (client) => {
      const existing = await findPublicationIntentByIdempotencyKey(client, { ownerUserId: userId, idempotencyKey })
      if (existing) {
        const sameRequest = existing.kind === 'proposal-merge'
          && existing.contentHash === contentHash
          && existing.snapshot?.proposalId === proposal.id
        if (!sameRequest || existing.status !== 'awaiting-wallet' || isExpired(existing)) {
          throw conflict('The idempotency key has already been used.')
        }
        const refreshed = existing.expectedWalletAddress === walletAddress
          ? existing
          : await updatePublicationIntentExpectedWallet(client, {
              id: existing.id,
              ownerUserId: userId,
              expectedWalletAddress: walletAddress,
            }) || existing
        return preparedResponse(refreshed, publicationConfig)
      }

      let intent
      try {
        intent = await createPublicationIntent(client, {
          ownerUserId: userId,
          contributorId: contributorRow.id,
          kind: 'proposal-merge',
          slug: article.slug,
          snapshot,
          contentHash,
          expectedWalletAddress: walletAddress,
          expectedRevisionNumber,
          chainId,
          realmPath,
          idempotencyKey,
          expiresAt,
        })
      } catch (error) {
        if (error?.code === '23505') throw conflict('Another publication is already in progress for this article.')
        throw error
      }
      return preparedResponse(intent, publicationConfig)
    })
  }

  // Forks an existing article into a brand-new article owned by the caller.
  // The realm's ForkArticle entrypoint records the (source slug, source
  // revision content hash) origin immutably; the indexer only writes
  // content.article_forks after verifying both the transaction arguments and
  // the realm's forkOf record.
  async function prepareArticleFork({ userId, contributorRow, walletAddress, input }) {
    const sourceSlug = assertSlug(cleanString(input.sourceSlug ?? input.sourceArticleSlug, 'sourceSlug', { required: true, max: 160 }))
    const idempotencyKey = cleanString(input.idempotencyKey, 'idempotencyKey', { required: true, max: 160 })
    if (idempotencyKey.length < 8) throw badRequest('idempotencyKey must be at least 8 characters.')

    const source = await getArticleBySlug(db, sourceSlug)
    if (!source || !source.revisionId) throw notFound('The source article does not exist.')

    // The fork is seeded from a specific published revision — the current one
    // unless the caller pinned an earlier revision by id.
    let sourceRevisionId = source.revisionId
    let sourceContentHash = source.contentHash
    const requestedRevisionId = cleanString(input.sourceRevisionId, 'sourceRevisionId', { required: false, max: 64 })
    if (requestedRevisionId) {
      const revision = await db.query(
        `select id, revision_number as "revisionNumber", content_hash as "contentHash"
           from content.article_revisions
          where id = $1::uuid and article_id = $2::uuid limit 1`,
        [requestedRevisionId, source.id],
      )
      if (!revision.rows[0]) throw badRequest('sourceRevisionId does not belong to the source article.')
      sourceRevisionId = revision.rows[0].id
      sourceContentHash = revision.rows[0].contentHash
    }
    if (!sourceContentHash) throw conflict('The source revision has no content hash to fork from.')

    const article = input.article && typeof input.article === 'object' ? input.article : {}
    const title = cleanString(article.title, 'title', { required: true, max: 160, maxBytes: 200 })
    const summary = cleanString(article.summary, 'summary', { required: true, max: 320, maxBytes: 1000 })
    const topicInput = cleanString(article.topic, 'topic', { required: true, max: 120, maxBytes: 500 })
    const tags = normalizeList(cleanList(article.tags, 'tags', { maxItems: 30, maxLength: 80 }))
    const references = normalizeList(cleanList(article.references, 'references', { maxItems: 30, maxLength: 500, reference: true }))
    const content = cleanString(article.content, 'content', { required: true, max: MAX_CONTENT_CHARS, maxBytes: MAX_CONTENT_CHARS })

    const topic = await findTopicBySlugOrName(db, topicInput)
    const topicName = (topic?.name || topicInput).normalize('NFC')
    const contentHash = hashArticleContent({ title, summary, topic: topicName, tags, content, references })

    const requestedSlug = input.articleSlug !== undefined && input.articleSlug !== null && input.articleSlug !== ''
      ? assertSlug(cleanString(input.articleSlug, 'articleSlug', { required: true, max: 160 }))
      : null
    const revisionSummary = cleanString(input.revisionSummary, 'revisionSummary', { required: false, max: 500 })
      || `Forked from ${sourceSlug}`.slice(0, 500)

    const tagsArg = sortUtf16(tags).join(',')
    const referencesArg = sortUtf16(references).join(',')
    const snapshot = {
      kind: 'article-fork',
      article: { title, summary, topic: topicName, tags, content, references },
      revisionSummary,
      topicId: topic?.id || null,
      expectedRevisionNumber: 1,
      expectedPreviousHash: null,
      functionName: 'ForkArticle',
      forkOf: {
        sourceArticleId: source.id,
        sourceSlug,
        sourceRevisionId,
        sourceRevisionNumber: source.revisionNumber ?? null,
        sourceContentHash,
      },
      args: [null, sourceSlug, sourceContentHash, title, summary, topicName, tagsArg, referencesArg, content],
    }
    const expiresAt = new Date(Date.now() + INTENT_TTL_MS)

    return run(async (client) => {
      const existing = await findPublicationIntentByIdempotencyKey(client, { ownerUserId: userId, idempotencyKey })
      if (existing) {
        const sameRequest = existing.kind === 'article-fork'
          && existing.contentHash === contentHash
          && existing.snapshot?.forkOf?.sourceSlug === sourceSlug
          && existing.snapshot?.forkOf?.sourceContentHash === sourceContentHash
        if (!sameRequest || existing.status !== 'awaiting-wallet' || isExpired(existing)) {
          throw conflict('The idempotency key has already been used.')
        }
        const refreshed = existing.expectedWalletAddress === walletAddress
          ? existing
          : await updatePublicationIntentExpectedWallet(client, {
              id: existing.id,
              ownerUserId: userId,
              expectedWalletAddress: walletAddress,
            }) || existing
        return preparedResponse(refreshed, publicationConfig)
      }

      const slug = requestedSlug || await allocateCreateSlug(client, title)
      if (requestedSlug && await slugExists(client, requestedSlug)) {
        throw conflict('The requested article slug is already in use.')
      }
      snapshot.args[0] = slug

      let intent
      try {
        intent = await createPublicationIntent(client, {
          ownerUserId: userId,
          contributorId: contributorRow.id,
          kind: 'article-fork',
          slug,
          snapshot,
          contentHash,
          expectedWalletAddress: walletAddress,
          expectedRevisionNumber: 1,
          chainId,
          realmPath,
          idempotencyKey,
          expiresAt,
        })
      } catch (error) {
        if (error?.code === '23505') throw conflict('Another publication is already in progress for this slug.')
        throw error
      }
      return preparedResponse(intent, publicationConfig)
    })
  }

  return {
    config: publicationConfig,

    async prepare({ userId, input }) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('The request body must be a JSON object.')
      const kind = input.kind
      if (!ARTICLE_KINDS.has(kind)) throw badRequest('kind must be article-create, article-revision, proposal-merge, or article-fork.')

      const contributor = await db.query(
        `select id, username, name, wallet_address as "walletAddress"
           from content.contributors where lower(owner_address) = $1 limit 1`,
        [userId],
      )
      const contributorRow = contributor.rows[0]
      if (!contributorRow) throw forbidden('Link a contributor profile before publishing.')
      // The expected signer is the wallet that owns this account — the same
      // address presented as the bearer token. The on-chain transaction is
      // what proves control of the key.
      const walletAddress = normalizeWalletAddress(userId)
      if (!walletAddress) throw badRequest('walletAddress is invalid.')
      if (input.walletAddress !== undefined && input.walletAddress !== null && input.walletAddress !== '') {
        const requested = normalizeWalletAddress(input.walletAddress)
        if (requested !== walletAddress) throw forbidden('The connected wallet does not match this account.')
      }

      if (kind === 'proposal-merge') {
        return prepareProposalMerge({ userId, contributorRow, walletAddress, input })
      }
      if (kind === 'article-fork') {
        return prepareArticleFork({ userId, contributorRow, walletAddress, input })
      }

      const article = input.article && typeof input.article === 'object' ? input.article : {}
      const title = cleanString(article.title, 'title', { required: true, max: 160, maxBytes: 200 })
      const summary = cleanString(article.summary, 'summary', { required: true, max: 320, maxBytes: 1000 })
      const topicInput = cleanString(article.topic, 'topic', { required: true, max: 120, maxBytes: 500 })
      const tags = normalizeList(cleanList(article.tags, 'tags', { maxItems: 30, maxLength: 80 }))
      const references = normalizeList(cleanList(article.references, 'references', { maxItems: 30, maxLength: 500, reference: true }))
      const content = cleanString(article.content, 'content', { required: true, max: MAX_CONTENT_CHARS, maxBytes: MAX_CONTENT_CHARS })
      const revisionSummary = kind === 'article-revision'
        ? cleanString(input.revisionSummary, 'revisionSummary', { required: true, max: 500 })
        : cleanString(input.revisionSummary, 'revisionSummary', { required: false, max: 500 }) || 'Initial publication'
      const idempotencyKey = cleanString(input.idempotencyKey, 'idempotencyKey', { required: true, max: 160 })
      if (idempotencyKey.length < 8) throw badRequest('idempotencyKey must be at least 8 characters.')

      const topic = await findTopicBySlugOrName(db, topicInput)
      const topicName = (topic?.name || topicInput).normalize('NFC')
      const topicId = topic?.id || null

      const tagsArg = sortUtf16(tags).join(',')
      const referencesArg = sortUtf16(references).join(',')
      const contentHash = hashArticleContent({ title, summary, topic: topicName, tags, content, references })
      const requestedSlug = kind === 'article-revision'
        ? assertSlug(cleanString(input.articleSlug, 'articleSlug', { required: true, max: 160 }))
        : null
      if (kind === 'article-create' && input.articleSlug !== undefined && input.articleSlug !== null && input.articleSlug !== '') {
        throw badRequest('articleSlug is not allowed for article creation.')
      }

      return run(async (client) => {
        const existing = await findPublicationIntentByIdempotencyKey(client, { ownerUserId: userId, idempotencyKey })
        if (existing) {
          const sameRequest = existing.kind === kind
            && existing.contentHash === contentHash
            && existing.snapshot?.revisionSummary === revisionSummary
            && (kind === 'article-create' || existing.slug === requestedSlug)
          if (!sameRequest || existing.status !== 'awaiting-wallet' || isExpired(existing)) {
            throw conflict('The idempotency key has already been used.')
          }
          // The contributor's linked wallet may have changed since the intent
          // was created; rebind the expected signer so the owner can still
          // sign with their current wallet.
          const refreshed = existing.expectedWalletAddress === walletAddress
            ? existing
            : await updatePublicationIntentExpectedWallet(client, {
                id: existing.id,
                ownerUserId: userId,
                expectedWalletAddress: walletAddress,
              }) || existing
          return preparedResponse(refreshed, publicationConfig)
        }

        let slug
        let expectedRevisionNumber
        let expectedPreviousHash = null

        if (kind === 'article-create') {
          if (input.articleSlug !== undefined && input.articleSlug !== null && input.articleSlug !== '') {
            throw badRequest('articleSlug is not allowed for article creation.')
          }
          slug = await allocateCreateSlug(client, title)
          expectedRevisionNumber = 1
        } else {
          slug = requestedSlug
          const context = await articlePublicationContext(client, slug)
          if (!context) throw notFound('The requested article does not exist.')
          if (context.status !== 'published') throw notFound('The requested article does not exist.')
          const creatorWallet = await getArticlePublisherWallet(client, slug, context.id)
          if (creatorWallet && creatorWallet !== walletAddress) {
            throw forbidden('Only the original article author may prepare a revision.')
          }
          expectedRevisionNumber = Number(context.currentRevisionNumber) + 1
          expectedPreviousHash = context.currentContentHash || null
        }

        const args = [slug, title, summary, topicName, tagsArg, referencesArg, content]
        const snapshot = {
          kind,
          article: { title, summary, topic: topicName, tags, content, references },
          revisionSummary,
          topicId,
          expectedRevisionNumber,
          expectedPreviousHash,
          args,
        }
        const expiresAt = new Date(Date.now() + INTENT_TTL_MS)
        let intent
        try {
          intent = await createPublicationIntent(client, {
            ownerUserId: userId,
            contributorId: contributorRow.id,
            kind,
            slug,
            snapshot,
            contentHash,
            expectedWalletAddress: walletAddress,
            expectedRevisionNumber,
            chainId,
            realmPath,
            idempotencyKey,
            expiresAt,
          })
        } catch (error) {
          if (error?.code === '23505') throw conflict('Another publication is already in progress for this article.')
          throw error
        }
        return preparedResponse(intent, publicationConfig)
      })
    },

    async submit({ userId, publicationId, input }) {
      const intent = await getOwnedPublicationIntent(db, { id: publicationId, ownerUserId: userId })
      if (!intent) throw notFound('The requested publication does not exist.')
      if (isExpired(intent)) {
        await markPublicationIntentExpired(db, intent.id)
        throw conflict('The publication intent has expired.')
      }
      const transactionHash = assertTransactionHash(input?.transactionHash)
      const submittedChainId = cleanString(input?.chainId, 'chainId', { required: true, max: 80 })
      if (submittedChainId !== intent.chainId) throw badRequest('chainId does not match the prepared publication.')

      if (intent.status === 'awaiting-wallet') {
        let updated
        try {
          updated = await submitPublicationIntent(db, {
            id: intent.id,
            ownerUserId: userId,
            chainId: intent.chainId,
            transactionHash,
          })
        } catch (error) {
          if (error?.code === '23505') throw conflict('This transaction hash is already attached to another publication.')
          throw error
        }
        if (!updated) throw conflict('The publication intent is no longer awaiting a wallet transaction.')
        return statusResponse(updated)
      }

      if (['submitted', 'indexing', 'confirmed'].includes(intent.status)) {
        if (intent.transactionHash !== transactionHash) throw conflict('A different transaction hash was already submitted.')
        const verificationStatus = await verificationStatusForRevision(db, intent.revisionId)
        return statusResponse(intent, { verificationStatus, explorerUrl: explorerUrlFor(config, transactionHash) })
      }

      throw conflict(`The publication intent is ${intent.status}.`)
    },

    async status({ userId, publicationId }) {
      let intent = await getOwnedPublicationIntent(db, { id: publicationId, ownerUserId: userId })
      if (!intent) throw notFound('The requested publication does not exist.')
      if (isExpired(intent)) {
        await markPublicationIntentExpired(db, intent.id)
        intent = await getOwnedPublicationIntent(db, { id: publicationId, ownerUserId: userId })
      }
      const verificationStatus = await verificationStatusForRevision(db, intent.revisionId)
      return statusResponse(intent, {
        verificationStatus,
        explorerUrl: intent.transactionHash ? explorerUrlFor(config, intent.transactionHash) : null,
      })
    },
  }
}

function explorerUrlFor(config, transactionHash) {
  const template = config.explorerTransactionUrl || process.env.GNO_TX_EXPLORER_URL || ''
  if (!template) return null
  try {
    return template.replaceAll('{hash}', encodeURIComponent(transactionHash))
  } catch {
    return null
  }
}
