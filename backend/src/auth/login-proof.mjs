import { transactionSucceeded } from '../indexer/confirmation-processor.mjs'
import { findPublishArticleCall } from '../indexer/transaction-verifier.mjs'

// Pure decision: does this transaction prove the challenge's address
// signed Login(nonce) on the configured realm?
export function verifyLoginTransaction({ tx, challenge, realmPath }) {
  if (!transactionSucceeded(tx)) return { ok: false, reason: 'TRANSACTION_NOT_CONFIRMED' }
  const call = findPublishArticleCall(tx, { realmPath, functionName: 'Login' })
  if (!call) return { ok: false, reason: 'WRONG_TRANSACTION' }
  if (String(call.caller).trim().toLowerCase() !== challenge.address) return { ok: false, reason: 'SIGNER_MISMATCH' }
  if (call.args?.[0] !== challenge.nonce) return { ok: false, reason: 'NONCE_MISMATCH' }
  return { ok: true }
}
