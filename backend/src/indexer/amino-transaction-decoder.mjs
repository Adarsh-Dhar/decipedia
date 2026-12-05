import { gnoCodec, std } from '@gnolang/amino-ts/gno'

const codec = gnoCodec()

function rawTransactionValue(response) {
  if (typeof response === 'string') return response
  if (!response || typeof response !== 'object') return null
  const candidates = [
    response.tx,
    response.Tx,
    response.raw_tx,
    response.rawTx,
    response.result?.tx,
    response.result?.Tx,
    response.result?.raw_tx,
    response.result?.rawTx,
  ]
  return candidates.find((value) => typeof value === 'string' && value.trim()) || null
}

/** Decode the base64 Amino transaction returned by Tendermint2/Gno /tx. */
export function decodeAminoTransaction(rawTx) {
  if (typeof rawTx !== 'string' || !rawTx.trim()) return null
  try {
    const bytes = Buffer.from(rawTx.trim(), 'base64')
    if (!bytes.length) return null
    return codec.unmarshal(std.Tx, bytes)
  } catch {
    return null
  }
}

/** Add a decoded tx alongside the RPC envelope without discarding tx_result. */
export function decodeAminoTransactionResponse(response) {
  const raw = rawTransactionValue(response)
  const decoded = decodeAminoTransaction(raw)
  if (!decoded) return response
  return { ...response, decodedTx: decoded }
}

export function transactionMessages(response) {
  const decoded = decodeAminoTransactionResponse(response)?.decodedTx
  return Array.isArray(decoded?.msgs) ? decoded.msgs : []
}
