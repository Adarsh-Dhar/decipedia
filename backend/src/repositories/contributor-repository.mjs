import { badRequest } from '../http.mjs'
import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'

const SORTS = {
  articles: { column: 'articles', cast: '::int' },
  revisions: { column: 'revisions', cast: '::int' },
  contributions: { column: 'contributions', cast: '::int' },
  recent: { column: 'lastActivity', cast: '::timestamptz' },
  verified: { column: 'verifiedArticles', cast: '::int' },
  reputation: { column: 'reputationScore', cast: '::float8' },
  discussion: { column: 'discussionContributions', cast: '::int' },
  approvalsGiven: { column: 'approvalsGiven', cast: '::int' },
  reviewsReceived: { column: 'reviewsReceived', cast: '::int' },
  reviewsGiven: { column: 'reviewsGiven', cast: '::int' },
}

// Reputation score weights (see services/contributor-service.mjs for the
// public breakdown). Raw signals are summed then decayed with a 180-day
// half-life anchored at the contributor's last activity, so dormant accounts
// slowly lose ranking ground without their history being rewritten.
// Quality-based reputation events are added on top with their own per-event
// decay already applied — they are never double-decayed here.
const REPUTATION_SCORE_SQL = `
  coalesce(
    round((
      (base.verified_articles * 3
      + base.reviews_received * 2
      + base.approvals_given
      + base.corrections_accepted * 2
      + base.claims_mapped
      + base.discussion_contributions)
      * power(0.5, extract(epoch from (now() - base.last_activity)) / (180.0 * 86400))
      + coalesce(base.event_points, 0)
    )::numeric, 2),
    0
  )
`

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
    stats.reviews_received as "reviewsReceived",
    stats.approvals_given as "approvalsGiven",
    stats.reviews_given as "reviewsGiven",
    stats.consensus_matches as "consensusMatches",
    stats.discussion_contributions as "discussionContributions",
    stats.reputation_score as "reputationScore"
  from content.contributors c
  join lateral (
    select base.*,
      ${REPUTATION_SCORE_SQL} as reputation_score
    from (
      select
        count(distinct ar.article_id)::int as articles,
        count(ar.id)::int as revisions,
        -- Last activity spans every reputation signal, not just authored
        -- revisions: reviewers and discussants who never published still
        -- decay from their most recent review/discussion. greatest() ignores
        -- NULLs, so an account with no activity at all stays NULL.
        greatest(
          max(ar.created_at),
          (select max(rv.created_at)
             from content.article_reviews rv
             join content.article_review_requests rr on rr.id = rv.request_id
             join content.article_revisions arv on arv.id = rr.revision_id
            where arv.author_id = c.id),
          (select max(rv2.created_at)
             from content.article_reviews rv2
            where rv2.reviewer_contributor_id = c.id),
          (select max(dc.created_at)
             from content.article_discussions dc
            where dc.author_contributor_id = c.id and dc.status = 'visible')
        ) as last_activity,
        count(distinct ar.article_id) filter (where ar.verification_status = 'verified')::int as verified_articles,
        count(ar.id) filter (where ar.verification_status = 'verified')::int as verified_revisions,
        -- Quality signals: reviews received on this contributor's own
        -- revisions, approvals they gave others, and how often their verdict
        -- matched the request's majority verdict.
        (select count(*)::int
           from content.article_reviews rv
           join content.article_review_requests rr on rr.id = rv.request_id
           join content.article_revisions arv on arv.id = rr.revision_id
          where arv.author_id = c.id and rv.verdict = 'approved') as reviews_received,
        (select count(*)::int from content.article_reviews rv
          where rv.reviewer_contributor_id = c.id and rv.verdict = 'approved') as approvals_given,
        (select count(*)::int from content.article_reviews rv
          where rv.reviewer_contributor_id = c.id) as reviews_given,
        (select count(*)::int from content.article_reviews rv
          where rv.reviewer_contributor_id = c.id
            and rv.verdict = (
              select x.verdict from content.article_reviews x
               where x.request_id = rv.request_id
               group by x.verdict
               order by count(*) desc, x.verdict asc
               limit 1)) as consensus_matches,
        (select count(*)::int from content.article_discussions dc
          where dc.author_contributor_id = c.id and dc.status = 'visible') as discussion_contributions,
        -- Corrections: disputes this contributor reported that were accepted
        -- (i.e. led to a correction or retraction).
        (select count(*)::int from content.claim_disputes cd
          where cd.reporter_id = c.id and cd.status = 'accepted') as corrections_accepted,
        -- Verifiability effort: claim-to-source mappings on own revisions.
        (select count(*)::int from content.article_claims cl
           join content.article_revisions cr on cr.id = cl.revision_id
          where cr.author_id = c.id and cl.status <> 'retracted') as claims_mapped,
        -- Quality-based reputation events, each decayed individually.
        (select coalesce(sum(e.points * power(0.5, extract(epoch from (now() - e.created_at)) / (180.0 * 86400))), 0)
           from content.contributor_reputation_events e
          where e.contributor_id = c.id and e.invalidated_at is null) as event_points
      from content.article_revisions ar
      where ar.author_id = c.id
    ) base
  ) stats on true
  where c.is_public = true
`

export async function listContributors(db, { q, sort = 'recent', cursor: rawCursor, limit = 20 }) {
  const sortKey = SORTS[sort]
  if (!sortKey) throw badRequest('sort must be one of: articles, revisions, contributions, recent, verified, reputation, discussion, approvalsGiven, reviewsReceived, reviewsGiven.')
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

// Per-topic reputation: the same quality signals as the profile stats,
// grouped by the topic of each authored revision.
export async function listContributorTopicStats(db, contributorId) {
  const result = await db.query(
    `select t.slug as "topicSlug", t.name as "topic",
            count(distinct ar.article_id)::int as articles,
            count(ar.id)::int as revisions,
            count(distinct ar.article_id) filter (where ar.verification_status = 'verified')::int as "verifiedArticles",
            (select count(*)::int
               from content.article_reviews rv
               join content.article_review_requests rr on rr.id = rv.request_id
               join content.article_revisions arv on arv.id = rr.revision_id
              where arv.author_id = $1::uuid and arv.topic_id = t.id and rv.verdict = 'approved') as "reviewsReceived"
       from content.article_revisions ar
       join content.topics t on t.id = ar.topic_id
      where ar.author_id = $1::uuid
      group by t.id, t.slug, t.name
      order by articles desc, revisions desc`,
    [contributorId],
  )
  return result.rows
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
