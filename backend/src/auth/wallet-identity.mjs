// Wallet-address identity.
//
// There is no sign-in: the connected Gno wallet address is the account
// identity. The browser sends the address as the bearer token; the backend
// validates its shape and uses the normalized address as userId. On-chain
// publication transactions remain the cryptographic proof of wallet
// ownership — the indexer only confirms intents signed by the expected
// wallet.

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

export function createWalletIdentityVerifier() {
  return async function verifyAccessToken(token) {
    const walletAddress = normalizeWalletAddress(token)
    if (!walletAddress) throw new InvalidAccessTokenError()
    return { userId: walletAddress, walletAddress, role: 'wallet' }
  }
}
