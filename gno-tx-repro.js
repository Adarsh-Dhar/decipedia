const crypto = require('crypto');
const {
  gnoCodec, std, vm, getSignaturePayload, addressToBech32,
} = require('@gnolang/amino-ts/gno');

const RPC = 'http://127.0.0.1:26657';
const cdc = gnoCodec();

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pubDer = publicKey.export({ format: 'der', type: 'spki' });
const pubBytes = new Uint8Array(pubDer.slice(-32));
const addrBytes = new Uint8Array(crypto.createHash('sha256').update(pubBytes).digest().subarray(0, 20));
const address = addressToBech32(addrBytes);
console.log('address:', address);

const call = {
  caller: addrBytes,
  send: [],
  pkgPath: 'gno.land/r/dev/articles',
  func: 'PublishArticle',
  args: ['repro-slug', 'Title', 'Summary', 'Topic', '', '', '# hi'],
};
const msgs = [{ typeUrl: '/vm.m_call', value: call }];
const fee = { gasWanted: 2000000, gasFee: { denom: 'ugnot', amount: 0n } };
const memo = '';

const doc = { chainID: 'dev', accountNumber: 0n, sequence: 0n, fee, msgs, memo };
const signBytes = getSignaturePayload(cdc, doc);
const sig = crypto.sign(null, Buffer.from(signBytes), privateKey);

const tx = {
  msgs,
  fee,
  signatures: [{
    pubKey: { typeUrl: '/tm.PubKeyEd25519', value: pubBytes },
    signature: new Uint8Array(sig),
  }],
  memo,
};

const txBytes = cdc.marshal(std.Tx, tx);
console.log('tx bytes:', txBytes.length);
const b64 = Buffer.from(txBytes).toString('base64');

fetch(`${RPC}/broadcast_tx_commit?tx=${encodeURIComponent(b64)}`)
  .then((r) => r.json())
  .then((j) => console.log(JSON.stringify(j, null, 2).slice(0, 3000)))
  .catch((e) => { console.error(e); process.exit(1); });
