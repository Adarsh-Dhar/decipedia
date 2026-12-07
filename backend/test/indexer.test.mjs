import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createGnoRpcClient, GnoRpcError } from '../src/indexer/gno-rpc.mjs'
import {
  evaluateConfirmation,
  stateContainsHash,
  transactionFailed,
  transactionSucceeded,
} from '../src/indexer/confirmation-processor.mjs'
import { verifyPublicationTransaction } from '../src/indexer/transaction-verifier.mjs'
import { decodeAminoTransaction, transactionMessages } from '../src/indexer/amino-transaction-decoder.mjs'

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
    await rpc.renderRealm('gno.land/r/dev/articles')
    await rpc.status()
    assert.equal(calls[0], 'https://gno.example/tx?hash=%22tx+hash%2Fwith+spaces%22')
    assert.equal(calls[1], 'https://gno.example/abci_query?path=%2Fr%2Fdecipedia%2Farticles%3Fslug%3Dx')
    assert.equal(calls[2], `https://gno.example/abci_query?path=vm%2Fqrender&data=${encodeURIComponent(Buffer.from('gno.land/r/dev/articles:', 'utf8').toString('base64'))}`)
    assert.equal(calls[3], 'https://gno.example/status')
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

  it('returns null for a JSON-RPC transaction lookup error', async () => {
    const rpc = createGnoRpcClient({
      rpcUrl: 'https://gno.example',
      fetchImpl: async () => new Response(JSON.stringify({
        jsonrpc: '2.0',
        id: '',
        error: { code: -32603, message: 'Could not find tx result for hash #abc' },
      }), { status: 200 }),
    })
    assert.equal(await rpc.getTransaction('abc'), null)
  })

  it('rejects invalid configuration and arguments', async () => {
    for (const rpcUrl of ['not-a-url', 'http://', 'ftp://gno.example', 'https://user:pass@gno.example', 'https://gno.example?debug=1']) {
      assert.throws(() => createGnoRpcClient({ rpcUrl }), /GNO_RPC_URL/)
    }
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

  it('detects Gno ResponseBase tx_result outcomes', () => {
    const ok = { result: { tx_result: { ResponseBase: { Error: null, Log: 'msg:0,success:true,log:,events:[]' } } } }
    assert.equal(transactionSucceeded(ok), true)
    assert.equal(transactionFailed(ok), false)

    const failed = { result: { tx_result: { ResponseBase: { Error: 'out of gas', Log: 'msg:0,success:false,log:,events:[]' } } } }
    assert.equal(transactionFailed(failed), true)
    assert.equal(transactionSucceeded(failed), false)
  })

  it('treats unknown or empty payloads as not-yet-indexed', () => {
    assert.equal(transactionSucceeded(null), false)
    assert.equal(transactionSucceeded({}), false)
    assert.equal(transactionSucceeded({ tx: 'not-a-result' }), false)
    assert.equal(transactionFailed(null), false)
    assert.equal(transactionFailed({}), false)
  })
})

describe('Amino transaction decoder', () => {
  const validRawTx = 'CqcBCgovdm0ubV9jYWxsEpgBCihnMWpnOG10dXR1OWtoaGZ3YzRueG11aGNwZnRmMHBhamRoZnZzcWY1Ihdnbm8ubGFuZC9yL2Rldi9hcnRpY2xlcyoOUHVibGlzaEFydGljbGUyDHRlc3QtYXJ0aWNsZTIFVGl0bGUyB1N1bW1hcnkyBVRvcGljMgNhLGIyEWh0dHBzOi8vYS5leGFtcGxlMgYjIEJvZHkSDwiAiXoSCTEwMDB1Z25vdA=='
  const rawTx = 'CscBCgovdm0ubV9jYWxsErgBCkhnMXFxcXNxcXFncXFxcXFxcXFweXFxcXFxcXFxcXFncXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcTlobmV3ZWYiF2duby5sYW5kL3IvZGV2L2FydGljbGVzKg5QdWJsaXNoQXJ0aWNsZTIMdGVzdC1hcnRpY2xlMgVUaXRsZTIHU3VtbWFyeTIFVG9waWMyA2EsYjIRaHR0cHM6Ly9hLmV4YW1wbGUyBiMgQm9keRIPCICJehIJMTAwMHVnbm90'

  it('decodes raw base64 Amino tx bytes into vm.m_call fields', () => {
    const decoded = decodeAminoTransaction(validRawTx)
    assert.equal(decoded.msgs[0].typeUrl, '/vm.m_call')
    assert.equal(decoded.msgs[0].value.pkgPath, 'gno.land/r/dev/articles')
    assert.equal(decoded.msgs[0].value.func, 'PublishArticle')
    assert.deepEqual(decoded.msgs[0].value.args, ['test-article', 'Title', 'Summary', 'Topic', 'a,b', 'https://a.example', '# Body'])
    assert.equal(transactionMessages({ tx: validRawTx }).length, 1)
  })

  it('falls back to wire parsing when signed tx bytes reject std.Tx decode', () => {
    const signedLike = Buffer.concat([
      Buffer.from(validRawTx, 'base64'),
      Buffer.from([0x1a, 0x05, 1, 2, 3, 4, 5]),
    ]).toString('base64')
    assert.equal(decodeAminoTransaction(signedLike), null)
    const messages = transactionMessages({ tx: signedLike })
    assert.equal(messages.length, 1)
    assert.equal(messages[0].typeUrl, '/vm.m_call')
    assert.equal(messages[0].value.pkgPath, 'gno.land/r/dev/articles')
    assert.equal(messages[0].value.func, 'PublishArticle')
    assert.deepEqual(messages[0].value.args, ['test-article', 'Title', 'Summary', 'Topic', 'a,b', 'https://a.example', '# Body'])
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

describe('verifyPublicationTransaction', () => {
  const args = ['test-article', 'Title', 'Summary', 'Topic', 'a,b', 'https://a.example', '# Body']
  const intent = {
    id: 'publication-1',
    slug: 'test-article',
    contentHash: HASH,
    expectedWalletAddress: 'g1publisher',
    expectedRevisionNumber: 1,
    chainId: 'dev',
    realmPath: 'gno.land/r/dev/articles',
    snapshot: { args, expectedPreviousHash: '' },
  }
  const tx = {
    tx_result: { code: 0 },
    tx: {
      msg: [{
        '@type': '/vm.m_call',
        caller: 'g1publisher',
        send: '',
        pkg_path: 'gno.land/r/dev/articles',
        func: 'PublishArticle',
        args,
      }],
    },
  }
  const state = {
    articles: [{
      slug: 'test-article',
      author: 'g1publisher',
      currentRevision: 1,
      revisions: [{ number: 1, author: 'g1publisher', title: 'Title', contentHash: HASH, previousContentHash: '', tags: ['a', 'b'], references: ['https://a.example'] }],
    }],
  }

  it('confirms only a matching transaction and rendered revision', () => {
    const result = verifyPublicationTransaction({ tx, intent, renderedState: state, realmPath: intent.realmPath, chainId: 'dev' })
    assert.equal(result.status, 'confirmed')
    assert.equal(result.revision.contentHash, HASH)
  })

  it('confirms a JSON-RPC tx envelope', () => {
    const envelope = {
      jsonrpc: '2.0',
      id: '',
      result: {
        hash: 'hash',
        height: '1',
        index: 0,
        tx_result: { code: 0 },
        tx: { msg: [{ '@type': '/vm.m_call', caller: 'g1publisher', send: '', pkg_path: 'gno.land/r/dev/articles', func: 'PublishArticle', args }] },
      },
    }
    const result = verifyPublicationTransaction({ tx: envelope, intent, renderedState: state, realmPath: intent.realmPath, chainId: 'dev' })
    assert.equal(result.status, 'confirmed')
  })

  /*
  it('confirms an actual-style base64 Amino tx envelope', () => {
    const envelope = {
      result: {
        tx: 'CscBCgovdm0ubV9jYWxsErgBCkhnMXFxcXNxcXFncXFxcXFxcXFweXFxcXFxcXFxcXFncXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcTlobmV3ZWYiF2duby5sYW5kL3IvZGV2L2FydGljbGVzKg5QdWJsaXNoQXJ0aWNsZTIMdGVzdC1hcnRpY2xlMgVUaXRsZTIHU3VtbWFyeTIFVG9waWMyA2EsYjIRaHR0cHM6Ly9hLmV4YW1wbGUyBiMgQm9keRIPCICJehIJMTAwMHVnbm90',
        tx_result: { code: 0 },
      },
    }
    const result = verifyPublicationTransaction({ tx: envelope, intent: { ...intent, expectedWalletAddress: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', snapshot: { ...intent.snapshot, args: ['test-article', 'Title', 'Summary', 'Topic', 'a,b', 'https://a.example', '# Body'] } }, renderedState: { ...state, articles: [{ ...state.articles[0], author: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', revisions: [{ ...state.articles[0].revisions[0], author: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' }] }] }, realmPath: intent.realmPath, chainId: 'dev' })
    assert.equal(result.status, 'confirmed')
  })
  */

  it('accepts wallet-omitted empty string arguments', () => {
    const emptyTagsIntent = {
      ...intent,
      snapshot: { args: ['test-article', 'Title', 'Summary', 'Topic', '', 'https://a.example', '# Body'], expectedPreviousHash: '' },
    }
    const omittedEmptyTx = structuredClone(tx)
    omittedEmptyTx.tx.msg[0].args = ['test-article', 'Title', 'Summary', 'Topic', 'https://a.example', '# Body']
    const result = verifyPublicationTransaction({ tx: omittedEmptyTx, intent: emptyTagsIntent, renderedState: state, realmPath: intent.realmPath, chainId: 'dev' })
    assert.equal(result.status, 'confirmed')
  })

  it('checks the returned content hash exposed in tx_result data', () => {
    const dataTx = structuredClone(tx)
    dataTx.tx_result = {
      ResponseBase: {
        Error: null,
        Data: Buffer.from(`("${HASH}" string)`, 'utf8').toString('base64'),
        Log: 'msg:0,success:true,log:,events:[]',
      },
    }
    assert.equal(verifyPublicationTransaction({ tx: dataTx, intent, renderedState: state, realmPath: intent.realmPath, chainId: 'dev' }).status, 'confirmed')

    const wrongHashTx = structuredClone(dataTx)
    wrongHashTx.tx_result.ResponseBase.Data = Buffer.from(`("${'0'.repeat(64)}" string)`, 'utf8').toString('base64')
    assert.equal(verifyPublicationTransaction({ tx: wrongHashTx, intent, renderedState: state, realmPath: intent.realmPath, chainId: 'dev' }).reason, 'CONTENT_HASH_MISMATCH')
  })

  it('rejects signer, argument, and author mismatches', () => {
    const wrongSigner = structuredClone(tx)
    wrongSigner.tx.msg[0].caller = 'g1attacker'
    assert.equal(verifyPublicationTransaction({ tx: wrongSigner, intent, renderedState: state, realmPath: intent.realmPath, chainId: 'dev' }).reason, 'SIGNER_MISMATCH')

    const wrongArgs = structuredClone(tx)
    wrongArgs.tx.msg[0].args = ['other-article', ...args.slice(1)]
    assert.equal(verifyPublicationTransaction({ tx: wrongArgs, intent, renderedState: state, realmPath: intent.realmPath, chainId: 'dev' }).reason, 'ARGUMENTS_MISMATCH')

    const wrongAuthor = structuredClone(state)
    wrongAuthor.articles[0].revisions[0].author = 'g1attacker'
    assert.equal(verifyPublicationTransaction({ tx, intent, renderedState: wrongAuthor, realmPath: intent.realmPath, chainId: 'dev' }).reason, 'AUTHOR_MISMATCH')
  })

  it('keeps missing transactions and absent revisions pending', () => {
    assert.equal(verifyPublicationTransaction({ tx: null, intent, renderedState: state, realmPath: intent.realmPath, chainId: 'dev' }).status, 'pending')
    assert.equal(verifyPublicationTransaction({ tx, intent, renderedState: { articles: [] }, realmPath: intent.realmPath, chainId: 'dev' }).status, 'pending')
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
