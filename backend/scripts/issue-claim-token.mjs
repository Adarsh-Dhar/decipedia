#!/usr/bin/env node
// Issues (or rotates) a claim token for a contributor profile so its owner can
// link the profile to their account via POST /v1/me/contributor-link.
//
// Usage:
//   DATABASE_URL=... node backend/scripts/issue-claim-token.mjs <username>
//
// The plaintext token is printed exactly once — distribute it to the profile
// owner over a secure channel. Only its SHA-256 digest is stored.

import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import pg from 'pg'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true })
dotenv.config({ path: path.join(projectRoot, '.env.development.local'), quiet: true })
dotenv.config({ path: path.join(projectRoot, 'backend', '.env.local'), quiet: true, override: true })

const username = process.argv[2]
if (!username) {
  console.error('Usage: node backend/scripts/issue-claim-token.mjs <username>')
  process.exit(1)
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required.')
  process.exit(1)
}

const token = randomBytes(32).toString('base64url')
const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex')

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
try {
  const result = await pool.query(
    `update content.contributors set claim_token_hash = $2
      where lower(username) = lower($1)
      returning username`,
    [username, tokenHash],
  )
  if (!result.rows.length) {
    console.error(`issue-claim-token: no contributor named "${username}".`)
    process.exit(1)
  }
  console.log(`Claim token for ${result.rows[0].username} (shown once):`)
  console.log(token)
} finally {
  await pool.end()
}
