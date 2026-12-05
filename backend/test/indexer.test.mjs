import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createGnoRpcClient, GnoRpcError } from '../src/indexer/gno-rpc.mjs'
import {
  evaluateConfirmation,
  stateContainsHash,
  transactionFailed,
  transactionSucceeded,
} from '../src/indexer/confirmation-processor.mjs'

const HASH = 'a'.repeat(64)

describe('gno rpc client', () => {
  it('builds tx and abci_query routes against the configured base URL', async () => {
    const calls = []
    const fetchImpl = async (url) => {
      calls.push(url)
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    const rpc = createGnoRpcClient({ rpcUrl: 'https://gno.example/', fetchImpl })
    await rpc.getTransaction('tx hash/with spaces')
    await rpc.queryState('/r/decipedia/articles?slug=x')
    assert.equal(calls[0], 'https://gno.example/tx?hash=tx%20hash%2Fwith%20spaces')
    assert.equal(calls[1], 'https://gno.example/abci_query?path=%2Fr%2Fdecipedia%2Farticles%3Fslug%3Dx')
  })

  it('throws GnoRpcError on non-2xx responses', async () => {
    const rpc = createGnoRpcClient({
      rpcUrl: 'https://gno.example',
      fetchImpl: async () => new Response('nope', { status: 502 }),
    })
    await assert.rejects(rpc.getTransaction('abc'), (error) => {
      assert.ok(error instanceof GnoRpcError)
      assert.equal(error.status, 502)
      return true
    })
  })

  it('rejects invalid configuration and arguments', async () => {
    assert.throws(() => createGnoRpcClient({ rpcUrl: 'not-a-url' }), /GNO_RPC_URL/)
    const rpc = createGnoRpcClient({ rpcUrl: 'https://gno.example', fetchImpl: async () => new Response('{}') })
    await assert.rejects(rpc.getTransaction('  '), /hash/)
    await assert.rejects(rpc.queryState(''), /path/)
  })
})

describe('transaction outcome detection', () => {
  it('detects explicit success and failure codes across response shapes', () => {
    assert.equal(transactionSucceeded({ tx_result: { code: 0 } }), true)
    assert.equal(transactionSucceeded({ result: { code: 0, gas_wanted: 1 } }), true)
    assert.equal(transactionSucceeded({ code: 0 }), true)
    assert.equal(transactionFailed({ tx_result: { code: 1 } }), true)
    assert.equal(transactionSucceeded({ tx_result: { code: 1 } }), false)
    assert.equal(transactionFailed({ tx_result: { error: 'out of gas' } }), true)
  })

  it('treats unknown or empty payloads as not-yet-indexed', () => {
    assert.equal(transactionSucceeded(null), false)
    assert.equal(transactionSucceeded({}), false)
    assert.equal(transactionFailed(null), false)
    assert.equal(transactionFailed({}), false)
  })
})

describe('evaluateConfirmation', () => {
  const okTx = { tx_result: { code: 0 } }
  const matchingState = { value: { records: [{ contentHash: HASH }] } }

  it('confirms only when the tx succeeded and realm state contains the content hash', () => {
    assert.equal(evaluateConfirmation({ tx: okTx, stateResponse: matchingState, contentHash: HASH }), 'confirm')
  })

  it('rejects when the tx failed on-chain', () => {
    assert.equal(
      evaluateConfirmation({ tx: { tx_result: { code: 32 } }, stateResponse: matchingState, contentHash: HASH }),
      'reject',
    )
  })

  it('rejects when the realm state does not contain the expected hash', () => {
    assert.equal(
      evaluateConfirmation({ tx: okTx, stateResponse: { value: { records: [] } }, contentHash: HASH }),
      'reject',
    )
  })

  it('retries while the transaction or state is unavailable', () => {
    assert.equal(evaluateConfirmation({ tx: null, stateResponse: null, contentHash: HASH }), 'retry')
    assert.equal(evaluateConfirmation({ tx: {}, stateResponse: matchingState, contentHash: HASH }), 'retry')
    assert.equal(evaluateConfirmation({ tx: okTx, stateResponse: null, contentHash: HASH }), 'retry')
  })
})

describe('stateContainsHash', () => {
  it('matches the hash inside serialized realm state', () => {
    assert.equal(stateContainsHash({ value: `prefix ${HASH} suffix` }, HASH), true)
    assert.equal(stateContainsHash({ value: 'other' }, HASH), false)
    assert.equal(stateContainsHash(null, HASH), false)
    assert.equal(stateContainsHash({ value: HASH }, ''), false)
  })
})
