import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { badRequest, conflict, unauthorized } from '../http.mjs'
import { normalizeWalletAddress } from '../auth/wallet-identity.mjs'
import { issueSessionToken } from '../auth/session-token.mjs'
import { verifyLoginTransaction } from '../auth/login-proof.mjs'

const CHALLENGE_TTL_MS = 5 * 60 * 1000
const MAX_RECENT_CHALLENGES = 20
const sha256hex = (value) => createHash('sha256').update(value).digest('hex')
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function sameHash(a, b) {
  const x = Buffer.from(a, 'hex')
  const y = Buffer.from(b, 'hex')
  return x.length === y.length && timingSafeEqual(x, y)
}

export function createAuthService(db, { rpc, realmPath, chainId, sessionSecret, sleep = defaultSleep }) {
  if (!rpc || !realmPath || !chainId || !sessionSecret) throw new Error('Auth requires rpc, realmPath, chainId and sessionSecret.')

  async function fetchTransaction(hash) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const tx = await rpc.getTransaction(hash)
        if (tx) return tx
      } catch { /* not indexed yet */ }
      await sleep(1000)
    }
    return null
  }

  return {
    async createChallenge({ address }) {
      const wallet = normalizeWalletAddress(address)
      if (!wallet) throw badRequest('address is invalid.')
      const recent = await db.query(
        `select count(*)::int as n from content.auth_challenges
          where address = $1 and created_at > now() - interval '10 minutes'`, [wallet])
      if (recent.rows[0].n >= MAX_RECENT_CHALLENGES) throw conflict('Too many login attempts. Try again shortly.')

      const nonce = randomBytes(24).toString('base64url')
      const secret = randomBytes(32).toString('base64url')
      const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS)
      await db.query(`delete from content.auth_challenges where expires_at < now() - interval '1 day'`)
      await db.query(
        `insert into content.auth_challenges (nonce, address, secret_hash, chain_id, realm_path, expires_at)
         values ($1, $2, $3, $4, $5, $6)`,
        [nonce, wallet, sha256hex(secret), chainId, realmPath, expiresAt])
      return {
        nonce,
        secret,
        expiresAt: expiresAt.toISOString(),
        transaction: { chainId, realmPath, functionName: 'Login', args: [nonce] },
      }
    },

    async verify({ address, nonce, secret, transactionHash }) {
      const wallet = normalizeWalletAddress(address)
      if (!wallet || typeof nonce !== 'string' || typeof secret !== 'string'
        || typeof transactionHash !== 'string' || !transactionHash || transactionHash.length > 200 || /\s/.test(transactionHash)) {
        throw badRequest('address, nonce, secret and transactionHash are required.')
      }
      const found = await db.query(
        `select nonce, address, secret_hash as "secretHash" from content.auth_challenges
          where nonce = $1 and address = $2 and consumed_at is null and expires_at > now()`,
        [nonce, wallet])
      const challenge = found.rows[0]
      if (!challenge || !sameHash(challenge.secretHash, sha256hex(secret))) {
        throw unauthorized('The login challenge is invalid or expired.')
      }
      const tx = await fetchTransaction(transactionHash)
      if (!tx) throw conflict('The login transaction is not visible on-chain yet. Retry in a moment.')
      const result = verifyLoginTransaction({ tx, challenge: { address: wallet, nonce }, realmPath })
      if (!result.ok) throw unauthorized(`Login proof rejected: ${result.reason}.`)

      const consumed = await db.query(
        `update content.auth_challenges set consumed_at = now()
          where nonce = $1 and consumed_at is null returning nonce`, [nonce])
      if (!consumed.rows[0]) throw unauthorized('The login challenge was already used.')

      const { token, expiresAt } = issueSessionToken({ address: wallet, secret: sessionSecret })
      return { token, address: wallet, expiresAt }
    },
  }
}
