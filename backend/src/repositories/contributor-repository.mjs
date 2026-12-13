import { badRequest } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'

const SORTS = {
  articles: { column: 'articles', cast: '::int' },
  revisions: { column: 'revisions', cast: '::int' },
  contributions: { column: 'contributions', cast: '::int' },
  recent: { column: 'lastActivity', cast: '::timestamptz' },
  verified: { column: 'verifiedArticles', cast: '::int' },
  acceptedReviews: { column: 'acceptedReviews', cast: '::int' },
  reviewsGiven: { column: 'reviewsGiven', cast: '::int' },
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
    c.owner_address as "ownerAddress",
    stats.articles,
    stats.revisions,
    (stats.articles + stats.revisions)::int as contributions,
    stats.last_activity as "lastActivity",
    stats.last_activity::text as "lastActivityCursor",
    stats.verified_articles as "verifiedArticles",
    stats.verified_revisions as "verifiedRevisions",
    stats.accepted_reviews as "acceptedReviews",
    stats.reviews_given as "reviewsGiven",
    stats.discussion_contributions as "discussionContributions"
  from content.contributors c
  join lateral (
    select
      count(distinct ar.article_id)::int as articles,
      count(ar.id)::int as revisions,
      max(ar.created_at) as last_activity,
      count(distinct ar.article_id) filter (where ar.verification_status = 'verified')::int as verified_articles,
      count(ar.id) filter (where ar.verification_status = 'verified')::int as verified_revisions,
      (select count(*)::int from content.article_reviews rv
        where rv.reviewer_contributor_id = c.id and rv.verdict = 'approved') as accepted_reviews,
      (select count(*)::int from content.article_reviews rv
        where rv.reviewer_contributor_id = c.id) as reviews_given,
      (select count(*)::int from content.article_discussions dc
        where dc.author_contributor_id = c.id and dc.status = 'visible') as discussion_contributions
    from content.article_revisions ar
    where ar.author_id = c.id
  ) stats on true
  where c.is_public = true
`

export async function listContributors(db, { q, sort = 'recent', cursor: rawCursor, limit = 20 }) {
  const sortKey = SORTS[sort]
  if (!sortKey) throw badRequest('sort must be one of: articles, revisions, contributions, recent, verified, acceptedReviews, reviewsGiven.')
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
    const keyColumn = `"${sortKey.column}"`
    clauses.push(`(s.${keyColumn} < $${params.length - 1}${sortKey.cast} or (s.${keyColumn} = $${params.length - 1}${sortKey.cast} and s.id < $${params.length}::uuid))`)
  }
  const where = clauses.length ? ` where ${clauses.join(' and ')}` : ''
  params.push(limit + 1)

  const result = await db.query(
    `select * from (${CONTRIBUTOR_SELECT}) s${where}
     order by s."${sortKey.column}" desc nulls last, s.id desc
     limit $${params.length}`,
    params,
  )
  const rows = result.rows.slice(0, limit)
  const last = rows[rows.length - 1]
  let nextCursor = null
  if (result.rows.length > limit && last) {
    const value = sort === 'recent' ? last.lastActivityCursor : last[sortKey.column]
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

export async function getContributorByOwnerAddress(db, ownerAddress) {
  const normalized = normalizeWalletAddress(ownerAddress)
  if (!normalized) return null
  const result = await db.query(
    `select id, username, name, bio, wallet_address as "walletAddress", owner_address as "ownerAddress"
       from content.contributors where lower(owner_address) = $1 limit 1`,
    [normalized],
  )
  return result.rows[0] || null
}

// Claim-target lookup for account linking. Includes non-public profiles and
// the claim token hash; the hash must never leave the service layer.
export async function getContributorClaimTarget(db, username) {
  const result = await db.query(
    `select id, username, name, owner_address as "ownerAddress", is_public as "isPublic",
            claim_token_hash as "claimTokenHash"
       from content.contributors where lower(username) = lower($1) limit 1`,
    [username],
  )
  return result.rows[0] || null
}

// Self-serve signup: creates a public contributor profile owned by the
// caller's wallet address. wallet_address mirrors owner_address so public
// by-wallet lookups and revision authorship checks resolve correctly.
export async function createContributor(db, { username, name, bio, ownerAddress, walletAddress }) {
  const result = await db.query(
    `insert into content.contributors (username, name, bio, wallet_address, owner_address, is_public)
     values ($1, $2, $3, $4, $5, true)
     returning id, username, name, bio, wallet_address as "walletAddress", owner_address as "ownerAddress"`,
    [username, name, bio || null, walletAddress || null, ownerAddress],
  )
  return result.rows[0]
}

export async function updateContributorProfile(db, { ownerAddress, name, bio }) {
  const normalized = normalizeWalletAddress(ownerAddress)
  if (!normalized) return null
  const result = await db.query(
    `update content.contributors
        set name = $2, bio = $3
      where lower(owner_address) = $1
      returning id, username, name, bio, wallet_address as "walletAddress", owner_address as "ownerAddress"`,
    [normalized, name, bio],
  )
  return result.rows[0] || null
}

// Atomically links an unclaimed contributor to a wallet address. The
// `owner_address is null` predicate makes the claim single-use: a second
// wallet can never take over an already-linked profile.
export async function claimContributor(db, { contributorId, ownerAddress, claimTokenHash }) {
  const result = await db.query(
    `update content.contributors
        set owner_address = $2
      where id = $1::uuid and owner_address is null and claim_token_hash = $3
      returning id`,
    [contributorId, ownerAddress, claimTokenHash],
  )
  return result.rows[0] || null
}
