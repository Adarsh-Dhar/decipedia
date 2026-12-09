// Wallet-address identity.
//
// Sign-in is a wallet challenge: the browser proves control of the signing
// key by calling Login(nonce) on the article realm (see
// services/auth-service.mjs), and the backend issues an HMAC session token
// (see session-token.mjs). The verified wallet address becomes the account
// identity; on-chain publication transactions remain the cryptographic proof
// of wallet ownership for content writes.

export class InvalidAccessTokenError extends Error {
  constructor(message = 'The bearer token is invalid.') {
    super(message)
    this.name = 'InvalidAccessTokenError'
  }
}

// bech32 g1 addresses (Adena/Gno) or 0x-prefixed 20-byte hex addresses.
const WALLET_ADDRESS_PATTERN = /^(g1[02-9ac-hj-np-z]{20,58}|0x[0-9a-fA-F]{40})$/

export function normalizeWalletAddress(address) {
  if (typeof address !== 'string') return null
  const trimmed = address.trim()
  const lowered = trimmed.toLowerCase()
  if (!WALLET_ADDRESS_PATTERN.test(lowered)) return null
  return lowered
}
