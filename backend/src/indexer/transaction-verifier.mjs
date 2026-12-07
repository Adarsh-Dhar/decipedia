import { transactionFailed, transactionSucceeded } from './confirmation-processor.mjs'
import { transactionMessages } from './amino-transaction-decoder.mjs'
import { addressToBech32 } from '@gnolang/amino-ts/gno'

function normalizeAddress(value) {
  return String(value || '').trim().toLowerCase()
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function messageType(message) {
  return String(message?.typeUrl || message?.type_url || message?.['@type'] || message?.type || message?.Type || '')
}

function messageValue(message) {
  return asObject(message?.value) || message || {}
}

function transactionPayloadCandidates(tx) {
  return [
    tx?.tx,
    tx?.Tx,
    tx?.transaction,
    tx?.raw_tx,
    tx?.result?.tx,
    tx?.result?.Tx,
    tx?.result?.transaction,
    tx?.result?.raw_tx,
    tx?.result,
    tx,
  ]
}

function messageCandidates(tx) {
  const candidates = []
  candidates.push(...transactionMessages(tx))
  for (const payload of transactionPayloadCandidates(tx)) {
    const obj = asObject(payload)
    if (!obj) continue
    for (const key of ['msg', 'msgs', 'messages', 'Messages', 'Msgs']) {
      const value = obj[key]
      if (Array.isArray(value)) candidates.push(...value)
      else if (value && typeof value === 'object') candidates.push(value)
    }
    if (typeof obj.msg === 'string') {
      try {
        const parsed = JSON.parse(obj.msg)
        if (Array.isArray(parsed)) candidates.push(...parsed)
      } catch { /* leave unparsed */ }
    }
  }
  return candidates.filter((item) => asObject(item))
}

export function findPublishArticleCall(tx, { realmPath, functionName = 'PublishArticle' } = {}) {
  for (const message of messageCandidates(tx)) {
    const type = messageType(message)
    if (!type.includes('vm.m_call') && type !== '/vm.m_call') continue
    const value = messageValue(message)
    const pkgPath = value.pkg_path || value.pkgPath || value.PkgPath || value.package_path || value.packagePath
    const func = value.func || value.function || value.Function || value.function_name || value.functionName
    if (pkgPath !== realmPath || func !== functionName) continue
    const rawArgs = Array.isArray(value.args) ? value.args : Array.isArray(value.Args) ? value.Args : []
    const caller = value.caller || value.Caller || value.sender || value.Sender || ''
    return {
      message,
      caller: caller instanceof Uint8Array ? addressToBech32(caller) : caller,
      args: rawArgs.map(String),
    }
  }
  return null
}

function txResultCandidates(tx) {
  return [
    tx?.tx_result,
    tx?.TxResult,
    tx?.result?.tx_result,
    tx?.result?.TxResult,
    tx?.result?.result,
    tx?.result,
    tx?.txResult,
    tx,
  ]
}

function responseBase(candidate) {
  if (!candidate || typeof candidate !== 'object') return null
  return candidate.ResponseBase
    || candidate.response_base
    || candidate.responseBase
    || candidate.result?.ResponseBase
    || candidate.result?.response_base
    || candidate.result?.responseBase
    || null
}

// PublishArticle returns the decipedia-content-hash/v1 digest, which the node
// exposes base64-encoded in tx_result.ResponseBase.Data. When present it is a
// stronger link between this transaction and the prepared content hash than
// re-checking the encoded argument list (wallet encoders may normalize args).
function transactionReturnData(tx) {
  for (const candidate of txResultCandidates(tx)) {
    const base = responseBase(candidate)
    const data = base?.Data ?? base?.data
    if (typeof data !== 'string' || !data) continue
    try {
      const decoded = Buffer.from(data, 'base64').toString('utf8')
      if (decoded) return decoded
    } catch { /* keep looking */ }
  }
  return null
}

function parseRenderedState(renderedState) {
  if (renderedState == null) return null
  if (typeof renderedState === 'string') {
    try { return JSON.parse(renderedState) } catch { return null }
  }
  return asObject(renderedState)
}

function chainIdCandidates(tx) {
  const candidates = []
  for (const payload of transactionPayloadCandidates(tx)) {
    const obj = asObject(payload)
    if (!obj) continue
    candidates.push(obj.chain_id, obj.chainId, obj.ChainID, obj.chainID, obj.ChainId, obj.chainID, obj.tx?.chain_id, obj.tx?.ChainId)
  }
  return candidates.filter((value) => typeof value === 'string' && value.length > 0)
}

// Pure verification decision. The worker fetches the transaction and Render()
// state; this function decides whether they prove the prepared publication.
export function verifyPublicationTransaction({ tx, intent, renderedState, realmPath, chainId }) {
  if (transactionFailed(tx)) return { status: 'failed', reason: 'TRANSACTION_FAILED' }
  if (!transactionSucceeded(tx)) return { status: 'pending' }

  const expectedChainId = chainId || intent.chainId
  const txChainIds = chainIdCandidates(tx)
  if (txChainIds.length && expectedChainId && !txChainIds.includes(expectedChainId)) {
    return { status: 'failed', reason: 'WRONG_CHAIN' }
  }

  const call = findPublishArticleCall(tx, { realmPath: intent.realmPath || realmPath, functionName: 'PublishArticle' })
  if (!call) return { status: 'failed', reason: 'WRONG_TRANSACTION' }
  if (normalizeAddress(call.caller) !== normalizeAddress(intent.expectedWalletAddress)) {
    return { status: 'failed', reason: 'SIGNER_MISMATCH' }
  }
  const callArgs = Array.isArray(call.args) ? call.args : []
  if (callArgs[0] !== intent.slug) return { status: 'failed', reason: 'ARGUMENTS_MISMATCH' }
  const returnedData = transactionReturnData(tx)
  if (returnedData && intent.contentHash && !returnedData.includes(intent.contentHash)) {
    return { status: 'failed', reason: 'CONTENT_HASH_MISMATCH' }
  }

  const state = parseRenderedState(renderedState)
  if (!state || !Array.isArray(state.articles)) return { status: 'pending' }
  const article = state.articles.find((item) => item?.slug === intent.slug)
  if (!article || !Array.isArray(article.revisions)) return { status: 'pending' }

  const expectedWallet = normalizeAddress(intent.expectedWalletAddress)
  if (normalizeAddress(article.author) !== expectedWallet) {
    return { status: 'failed', reason: 'AUTHOR_MISMATCH' }
  }

  const revision = article.revisions.find((item) => item?.contentHash === intent.contentHash)
  if (!revision) return { status: 'pending' }
  if (normalizeAddress(revision.author) !== expectedWallet) {
    return { status: 'failed', reason: 'AUTHOR_MISMATCH' }
  }
  if (intent.expectedRevisionNumber != null && Number(revision.number) !== Number(intent.expectedRevisionNumber)) {
    return { status: 'failed', reason: 'REVISION_MISMATCH' }
  }
  const expectedPrevious = intent.snapshot?.expectedPreviousHash ?? ''
  if ((revision.previousContentHash || '') !== expectedPrevious) {
    return { status: 'failed', reason: 'REVISION_CHAIN_MISMATCH' }
  }

  return {
    status: 'confirmed',
    article: { slug: article.slug, author: article.author, currentRevision: article.currentRevision },
    revision: {
      number: revision.number,
      author: revision.author,
      title: revision.title,
      contentHash: revision.contentHash,
      previousContentHash: revision.previousContentHash || '',
      tags: Array.isArray(revision.tags) ? revision.tags : [],
      references: Array.isArray(revision.references) ? revision.references : [],
    },
  }
}
