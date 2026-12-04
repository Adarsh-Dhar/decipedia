import { badRequest } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'

const SORTS = {
  articles: { expr: 'stats.articles', direction: 'desc' },
  revisions: { expr: 'stats.revisions', direction: 'desc' },
  recent: { expr: 'stats.last_activity', direction: 'desc' },
}

const CONTRIBUTOR_SELECT = `
  select
    c.id,
    c.username,
    c.name,
    c.bio,
    c.avatar_url as "avatarUrl",
    c.wallet_address as "walletAddress",
    c.website_url as "websiteUrl",
    c.joined_at as "joinedAt",
    c.is_public as "isPublic",
    c.auth_user_id as "authUserId",
    stats.articles,
    stats.revisions,
    stats.last_activity as "lastActivity",
    stats.last_activity::text as "lastActivityCursor"
  from content.contributors c
  join lateral (
    select
      count(distinct ar.article_id)::int as articles,
      count(ar.id)::int as revisions,
      max(ar.created_at) as last_activity
    from content.article_revisions ar
    where ar.author_id = c.id
  ) stats on true
  where c.is_public = true
`

export async function listContributors(db, { q, sort = 'recent', cursor: rawCursor, limit = 20 }) {
  const sortKey = SORTS[sort]
  if (!sortKey) throw badRequest('sort must be one of: articles, revisions, recent.')
  const cursor = decodeCursor(rawCursor, 'contributors')
  if (cursor && cursor.sort !== sort) throw badRequest('The cursor does not match the requested sort order.')

  // The outer query selects from the aliased subquery `s`, so filters and
  // cursor conditions reference the subquery's output column names.
  const params = []
  const clauses = []
  if (q) {
    params.push(`%${q}%`)
    clauses.push(`(s.username ilike $${params.length} or s.name ilike $${params.length})`)
  }
  if (cursor) {
    params.push(cursor.v, cursor.id)
    const keyColumn = sort === 'articles' ? 'articles' : sort === 'revisions' ? 'revisions' : '"lastActivity"'
    const cast = sort === 'recent' ? '::timestamptz' : '::int'
    clauses.push(`(s.${keyColumn} < $${params.length - 1}${cast} or (s.${keyColumn} = $${params.length - 1}${cast} and s.id < $${params.length}::uuid))`)
  }
  const where = clauses.length ? ` where ${clauses.join(' and ')}` : ''
  params.push(limit + 1)

  const result = await db.query(
    `select * from (${CONTRIBUTOR_SELECT}) s${where}
     order by s."${sort === 'articles' ? 'articles' : sort === 'revisions' ? 'revisions' : 'lastActivity'}" ${sortKey.direction} nulls last, s.id ${sortKey.direction}
     limit $${params.length}`,
    params,
  )
  const rows = result.rows.slice(0, limit)
  const last = rows[rows.length - 1]
  let nextCursor = null
  if (result.rows.length > limit && last) {
    const value = sort === 'recent' ? last.lastActivityCursor : (sort === 'articles' ? last.articles : last.revisions)
    nextCursor = encodeCursor({ k: 'contributors', sort, v: value, id: last.id })
  }
  return { rows, nextCursor }
}

export async function listContributorsByIds(db, ids) {
  if (!ids.length) return []
  const result = await db.query(`${CONTRIBUTOR_SELECT} and c.id = any($1::uuid[])`, [ids])
  const byId = new Map(result.rows.map((row) => [row.id, row]))
  return ids.map((id) => byId.get(id)).filter(Boolean)
}

export async function getContributorByUsername(db, username) {
  const result = await db.query(`${CONTRIBUTOR_SELECT} and lower(c.username) = lower($1) limit 1`, [username])
  return result.rows[0] || null
}

export async function getContributorById(db, id) {
  const result = await db.query(`${CONTRIBUTOR_SELECT} and c.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export function normalizeWalletAddress(address) {
  if (typeof address !== 'string') return null
  const trimmed = address.trim()
  if (trimmed.length < 3 || trimmed.length > 160) return null
  // EVM-style hex addresses are case-insensitive; bech32 addresses must be
  // all-lowercase or all-uppercase, so lowercase comparison is canonical.
  return trimmed.toLowerCase()
}

export async function getContributorByWallet(db, address) {
  const normalized = normalizeWalletAddress(address)
  if (!normalized) return null
  const result = await db.query(
    `${CONTRIBUTOR_SELECT} and lower(c.wallet_address) = $1 limit 1`,
    [normalized],
  )
  return result.rows[0] || null
}

export async function getContributorByAuthUserId(db, authUserId) {
  const result = await db.query(
    `select id, username, name, wallet_address as "walletAddress", auth_user_id as "authUserId"
       from content.contributors where auth_user_id = $1::uuid limit 1`,
    [authUserId],
  )
  return result.rows[0] || null
}

// Claim-target lookup for account linking. Includes non-public profiles and
// the claim token hash; the hash must never leave the service layer.
export async function getContributorClaimTarget(db, username) {
  const result = await db.query(
    `select id, username, name, auth_user_id as "authUserId", is_public as "isPublic",
            claim_token_hash as "claimTokenHash"
       from content.contributors where lower(username) = lower($1) limit 1`,
    [username],
  )
  return result.rows[0] || null
}

// Atomically links an unclaimed contributor to an auth user. The
// `auth_user_id is null` predicate makes the claim single-use: a second
// account can never take over an already-linked profile.
export async function claimContributor(db, { contributorId, authUserId, claimTokenHash }) {
  const result = await db.query(
    `update content.contributors
        set auth_user_id = $2::uuid
      where id = $1::uuid and auth_user_id is null and claim_token_hash = $3
      returning id`,
    [contributorId, authUserId, claimTokenHash],
  )
  return result.rows[0] || null
}
