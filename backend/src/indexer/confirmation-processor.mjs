import { recordChainConfirmation, publishConfirmedPublication } from '../services/indexing-service.mjs'
import { verifyPublicationTransaction } from './transaction-verifier.mjs'
import {
  listSubmittedPublicationIntents,
  markPublicationIntentExpired,
  markPublicationIntentFailed,
  markPublicationIntentIndexing,
} from '../repositories/publication-repository.mjs'

// Chain confirmation processor.
//
// Scans content.article_revisions for rows in 'pending' state that already
// carry a transaction hash (set by the publication/submission flow once a
// user broadcasts the realm transaction), independently verifies each one
// against the Gno network, and only then calls recordChainConfirmation —
// the single trusted path allowed to set verification_status.
//
// Verification is deliberately strict and has three outcomes:
//   'confirm'  — transaction executed successfully AND the queried realm
//                state contains the revision's stored content hash.
//   'reject'   — transaction executed but the realm state does not contain
//                the expected content hash (deterministic mismatch).
//   'retry'    — transaction unknown, not yet indexed, or RPC failure;
//                the revision stays 'pending' for the next poll.
//
// The realm contract is not finalized (see openapi/API_CONTRACT_HANDOFF.md),
// so `resolveStatePath` is injected: the deployment decides which ABCI query
// path exposes the on-chain record for a given revision. The default check
// requires the revision's content_hash to appear in the queried state value.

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

function responseBaseError(base) {
  if (!base || typeof base !== 'object') return null
  return base.Error ?? base.error ?? base.Err ?? null
}

function responseBaseLog(base) {
  if (!base || typeof base !== 'object') return ''
  return typeof base.Log === 'string' ? base.Log : typeof base.log === 'string' ? base.log : ''
}

function resultCode(candidate) {
  if (!candidate || typeof candidate !== 'object') return NaN
  const code = candidate.code ?? candidate.Code ?? candidate.result?.code
  return typeof code === 'number' ? code : typeof code === 'string' && code.trim() !== '' ? Number(code) : NaN
}

// True only when the node explicitly reports the transaction failed
// (non-zero result code or an error payload). Unknown/missing transactions
// are NOT failures — they may simply not be indexed yet.
export function transactionFailed(tx) {
  if (tx == null || typeof tx !== 'object') return false
  for (const candidate of txResultCandidates(tx)) {
    if (!candidate || typeof candidate !== 'object') continue
    const code = resultCode(candidate)
    if (Number.isFinite(code)) return code !== 0
    if (candidate.error || candidate.Error) return true
    const base = responseBase(candidate)
    const baseError = responseBaseError(base)
    if (baseError != null && baseError !== '' && baseError !== false) return true
    if (/success:false/.test(responseBaseLog(base))) return true
  }
  return false
}

export function transactionSucceeded(tx) {
  if (tx == null || typeof tx !== 'object') return false
  if (transactionFailed(tx)) return false
  for (const candidate of txResultCandidates(tx)) {
    if (!candidate || typeof candidate !== 'object') continue
    const code = resultCode(candidate)
    if (Number.isFinite(code)) return code === 0
    const base = responseBase(candidate)
    const baseError = responseBaseError(base)
    if ((baseError == null || baseError === '') && /success:true/.test(responseBaseLog(base))) return true
  }
  // A node response without an explicit result code or success log is not
  // proof of execution.
  return false
}

export function stateContainsHash(stateResponse, contentHash) {
  if (typeof contentHash !== 'string' || contentHash.length === 0) return false
  try {
    return JSON.stringify(stateResponse).includes(contentHash)
  } catch {
    return false
  }
}

// Pure decision function — unit tested without a database.
export function evaluateConfirmation({ tx, stateResponse, contentHash }) {
  if (transactionFailed(tx)) return 'reject'
  if (!transactionSucceeded(tx)) return 'retry'
  if (stateResponse == null) return 'retry'
  return stateContainsHash(stateResponse, contentHash) ? 'confirm' : 'reject'
}

export async function processPendingConfirmations(client, {
  rpc,
  realmPath,
  resolveStatePath = () => realmPath,
  limit = 25,
}) {
  if (!rpc || typeof rpc.getTransaction !== 'function' || typeof rpc.queryState !== 'function') {
    throw new Error('A Gno RPC client is required.')
  }

  const pending = await client.query(
    `select rv.id as "revisionId", rv.content_hash as "contentHash",
            rv.transaction_hash as "transactionHash", a.slug as "articleSlug"
       from content.article_revisions rv
       join content.articles a on a.id = rv.article_id
      where rv.verification_status = 'pending'
        and rv.transaction_hash is not null
      order by rv.created_at asc
      limit $1`,
    [limit],
  )

  const summary = { scanned: pending.rows.length, confirmed: 0, rejected: 0, retried: 0, failed: 0 }

  for (const row of pending.rows) {
    let tx
    try {
      tx = await rpc.getTransaction(row.transactionHash)
    } catch {
      summary.retried += 1
      continue
    }
    if (tx == null) {
      summary.retried += 1
      continue
    }

    let stateResponse = null
    if (!transactionFailed(tx)) {
      try {
        stateResponse = await rpc.queryState(resolveStatePath(row))
      } catch {
        stateResponse = null
      }
    }

    const outcome = evaluateConfirmation({ tx, stateResponse, contentHash: row.contentHash })

    try {
      if (outcome === 'confirm') {
        await recordChainConfirmation(client, {
          revisionId: row.revisionId,
          transactionHash: row.transactionHash,
          verificationStatus: 'verified',
        })
        summary.confirmed += 1
      } else if (outcome === 'reject') {
        await recordChainConfirmation(client, {
          revisionId: row.revisionId,
          transactionHash: row.transactionHash,
          verificationStatus: 'failed',
        })
        summary.rejected += 1
      } else {
        summary.retried += 1
      }
    } catch (error) {
      summary.failed += 1
      console.error(`indexer: confirmation failed for revision ${row.revisionId}:`, error?.message || error)
    }
  }

  return summary
}

// Publication-intent processor. This is the Phase 2 trusted path: it only
// marks content verified after independently checking the transaction message,
// signer, realm path, function, arguments, execution result and Render() state.
export async function processPublicationIntents(db, {
  rpc,
  realmPath,
  chainId,
  limit = 25,
}) {
  if (!rpc || typeof rpc.getTransaction !== 'function' || typeof rpc.renderRealm !== 'function' || typeof rpc.status !== 'function') {
    throw new Error('A Gno RPC client with getTransaction, status and renderRealm is required.')
  }
  if (typeof db.query !== 'function') throw new Error('A database query interface is required.')

  const nodeStatus = await rpc.status()
  const nodeNetwork = nodeStatus?.result?.node_info?.network || nodeStatus?.node_info?.network
  if (nodeNetwork !== chainId) throw new Error(`Gno RPC chain mismatch: expected ${chainId}, got ${nodeNetwork || 'unknown'}.`)

  const intents = await listSubmittedPublicationIntents(db, { limit })
  const summary = { scanned: intents.length, confirmed: 0, rejected: 0, retried: 0, failed: 0, expired: 0 }

  for (const intent of intents) {
    if (new Date(intent.expiresAt).getTime() <= Date.now()) {
      await markPublicationIntentExpired(db, intent.id)
      summary.expired += 1
      continue
    }

    await markPublicationIntentIndexing(db, intent.id)

    let tx = null
    try {
      tx = await rpc.getTransaction(intent.transactionHash)
    } catch {
      summary.retried += 1
      continue
    }
    if (tx == null) {
      summary.retried += 1
      continue
    }

    let renderedState = null
    try {
      renderedState = await rpc.renderRealm(intent.realmPath || realmPath)
    } catch {
      renderedState = null
    }

    const verification = verifyPublicationTransaction({
      tx,
      intent,
      renderedState,
      realmPath,
      chainId,
    })

    try {
      if (verification.status === 'confirmed') {
        const run = typeof db.withTransaction === 'function'
          ? db.withTransaction
          : async (callback) => callback(db)
        await run(async (client) => publishConfirmedPublication(client, {
          intent,
          transactionHash: intent.transactionHash,
        }))
        summary.confirmed += 1
      } else if (verification.status === 'failed') {
        await markPublicationIntentFailed(db, { id: intent.id, reason: verification.reason })
        summary.rejected += 1
      } else {
        summary.retried += 1
      }
    } catch (error) {
      summary.failed += 1
      console.error(`indexer: publication ${intent.id} failed:`, error?.message || error)
    }
  }

  return summary
}
