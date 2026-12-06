import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decodeAminoTransaction } from '../src/indexer/amino-transaction-decoder.mjs'
import { verifyPublicationTransaction } from '../src/indexer/transaction-verifier.mjs'

const rawTx = 'CqcBCgovdm0ubV9jYWxsEpgBCihnMWpnOG10dXR1OWtoaGZ3YzRueG11aGNwZnRmMHBhamRoZnZzcWY1Ihdnbm8ubGFuZC9yL2Rldi9hcnRpY2xlcyoOUHVibGlzaEFydGljbGUyDHRlc3QtYXJ0aWNsZTIFVGl0bGUyB1N1bW1hcnkyBVRvcGljMgNhLGIyEWh0dHBzOi8vYS5leGFtcGxlMgYjIEJvZHkSDwiAiXoSCTEwMDB1Z25vdA=='
const wallet = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5'
const args = ['test-article', 'Title', 'Summary', 'Topic', 'a,b', 'https://a.example', '# Body']

describe('real Gno /tx verification', () => {
  it('decodes raw base64 Amino and verifies the vm.m_call', () => {
    const result = verifyPublicationTransaction({
      tx: { result: { tx: rawTx, tx_result: { code: 0 } } },
      intent: {
        expectedWalletAddress: wallet,
        expectedRevisionNumber: 1,
        chainId: 'dev',
        realmPath: 'gno.land/r/dev/articles',
        slug: 'test-article',
        contentHash: 'a'.repeat(64),
        snapshot: { args, expectedPreviousHash: '' },
      },
      realmPath: 'gno.land/r/dev/articles',
      chainId: 'dev',
      renderedState: {
        articles: [{
          slug: 'test-article',
          author: wallet,
          currentRevision: 1,
          revisions: [{ number: 1, author: wallet, title: 'Title', contentHash: 'a'.repeat(64), previousContentHash: '', tags: ['a', 'b'], references: ['https://a.example'] }],
        }],
      },
    })
    assert.equal(result.status, 'confirmed')
  })

  it('recognizes a decoded Amino message via typeUrl', () => {
    const decoded = decodeAminoTransaction(rawTx)
    assert.equal(decoded.msgs[0].typeUrl, '/vm.m_call')

    const result = verifyPublicationTransaction({
      tx: {
        chain_id: 'dev',
        msgs: decoded.msgs,
        tx_result: { code: 0 },
      },
      intent: {
        expectedWalletAddress: wallet,
        expectedRevisionNumber: 1,
        chainId: 'dev',
        realmPath: 'gno.land/r/dev/articles',
        slug: 'test-article',
        contentHash: 'a'.repeat(64),
        snapshot: { args, expectedPreviousHash: '' },
      },
      realmPath: 'gno.land/r/dev/articles',
      chainId: 'dev',
      renderedState: {
        articles: [{
          slug: 'test-article',
          author: wallet,
          currentRevision: 1,
          revisions: [{ number: 1, author: wallet, title: 'Title', contentHash: 'a'.repeat(64), previousContentHash: '', tags: ['a', 'b'], references: ['https://a.example'] }],
        }],
      },
    })

    assert.equal(result.status, 'confirmed')
  })
})
