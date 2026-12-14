// Weekly digest worker: for every owner address with notification preferences
// enabled, builds the 7-day digest of followed topics/articles/contributors
// and records at most one digest notification per ISO week.
//
// Usage: DATABASE_URL=... node src/workers/digest-worker.mjs [--once]
// Intended to run weekly (cron) or continuously with DIGEST_POLL_MS.

import { createFollowService } from '../services/follow-service.mjs'
import { createNotificationService } from '../services/notification-service.mjs'
import { db, pool } from '../db/pool.mjs'

const once = process.argv.includes('--once')
const pollMs = Number(process.env.DIGEST_POLL_MS) || 24 * 60 * 60 * 1000

const notifications = createNotificationService(db)
const follows = createFollowService(db, { notify: (params) => notifications.notify(params) })

async function recipients() {
  // Every owner address that follows at least one topic, article or
  // contributor is a digest candidate.
  const result = await db.query(
    `select owner_address as "ownerAddress" from content.account_topic_follows
     union select owner_address from content.account_article_follows
     union select owner_address from content.account_contributor_follows`,
  )
  return result.rows.map((row) => row.ownerAddress)
}

async function tick() {
  const addresses = await recipients()
  let sent = 0
  for (const ownerAddress of addresses) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const digest = await follows.digest(ownerAddress, { send: true })
      if (digest.sent) sent += 1
    } catch (error) {
      console.error(`[digest-worker] ${ownerAddress}: ${error?.message || error}`)
    }
  }
  console.log(`[digest-worker] candidates=${addresses.length} digestsSent=${sent}`)
}

try {
  do {
    await tick()
    if (once) break
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  } while (true)
} finally {
  await pool.end()
}
