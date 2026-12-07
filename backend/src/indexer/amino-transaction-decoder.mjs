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
  const raw = rawTransactionValue(response)
  const decoded = raw ? decodeAminoTransaction(raw) : null
  if (Array.isArray(decoded?.msgs) && decoded.msgs.length) return decoded.msgs
  return parseAminoMessages(raw)
}

const WIRE_VARINT = 0
const WIRE_FIXED64 = 1
const WIRE_BYTES = 2
const WIRE_FIXED32 = 5

function readVarint(buffer, offset) {
  if (offset >= buffer.length) return null
  let value = 0n
  let shift = 0n
  let index = offset
  while (index < buffer.length) {
    const byte = buffer[index]
    index += 1
    value |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return [Number(value), index]
    shift += 7n
    if (shift > 63n) return null
  }
  return null
}

function parseFields(buffer) {
  const fields = []
  let offset = 0
  while (offset < buffer.length && fields.length < 1000) {
    const key = readVarint(buffer, offset)
    if (!key) break
    const [keyValue, afterKey] = key
    const fieldNumber = keyValue >> 3
    const wireType = keyValue & 7
    if (fieldNumber === 0) break
    if (wireType === WIRE_VARINT) {
      const value = readVarint(buffer, afterKey)
      if (!value) break
      fields.push({ field: fieldNumber, wire: wireType, value: value[0] })
      offset = value[1]
    } else if (wireType === WIRE_FIXED64) {
      if (afterKey + 8 > buffer.length) break
      fields.push({ field: fieldNumber, wire: wireType, value: buffer.subarray(afterKey, afterKey + 8) })
      offset = afterKey + 8
    } else if (wireType === WIRE_BYTES) {
      const length = readVarint(buffer, afterKey)
      if (!length) break
      const [size, dataStart] = length
      if (dataStart + size > buffer.length) break
      fields.push({ field: fieldNumber, wire: wireType, value: buffer.subarray(dataStart, dataStart + size) })
      offset = dataStart + size
    } else if (wireType === WIRE_FIXED32) {
      if (afterKey + 4 > buffer.length) break
      fields.push({ field: fieldNumber, wire: wireType, value: buffer.subarray(afterKey, afterKey + 4) })
      offset = afterKey + 4
    } else {
      break
    }
  }
  return fields
}

function fieldBytes(fields, fieldNumber) {
  return fields.find((field) => field.field === fieldNumber && field.wire === WIRE_BYTES)?.value || null
}

function fieldString(fields, fieldNumber) {
  const value = fieldBytes(fields, fieldNumber)
  return value ? value.toString('utf8') : ''
}

function callerValue(bytes) {
  if (!bytes || !bytes.length) return ''
  const text = bytes.toString('utf8')
  if (/^g1[0-9a-z]+$/.test(text)) return text
  if (bytes.length === 20) return new Uint8Array(bytes)
  return text
}

function parseCallValue(value) {
  const fields = parseFields(value)
  const caller = fieldBytes(fields, 1)
  const pkgPath = fieldString(fields, 4)
  const func = fieldString(fields, 5)
  const args = fields
    .filter((field) => field.field === 6 && field.wire === WIRE_BYTES)
    .map((field) => field.value.toString('utf8'))
  if (!pkgPath && !func && !args.length) return null
  return { caller: callerValue(caller), send: [], maxDeposit: [], pkgPath, func, args }
}

// Signed Gno transactions can contain signature fields that the generic
// std.Tx decoder rejects. The verifier only needs the vm.m_call payload, so
// fall back to a tolerant protobuf-wire read of the first msg Any fields.
function parseAminoMessages(rawTx) {
  if (typeof rawTx !== 'string' || !rawTx.trim()) return []
  let buffer
  try { buffer = Buffer.from(rawTx.trim(), 'base64') } catch { return [] }
  if (!buffer.length) return []
  const messages = []
  for (const topField of parseFields(buffer)) {
    if (topField.field !== 1 || topField.wire !== WIRE_BYTES) continue
    const anyFields = parseFields(topField.value)
    const typeUrl = fieldString(anyFields, 1)
    const valueBytes = fieldBytes(anyFields, 2)
    if (!valueBytes) continue
    const value = parseCallValue(valueBytes)
    if (!value) continue
    if (!typeUrl.includes('m_call') && !value.pkgPath && !value.func) continue
    messages.push({ typeUrl: typeUrl || '/vm.m_call', value })
  }
  return messages
}
