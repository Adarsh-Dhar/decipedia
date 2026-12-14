// Subject communities: curated groups of contributors that organize articles
// around a subject. Membership roles: member / steward. Stewards (and the
// creator) curate articles and work the review queue.

const COMMUNITY_SELECT = `
  select
    c.id,
    c.slug,
    c.name,
    c.description,
    c.topic_id as "topicId",
    t.name as "topicName",
    t.slug as "topicSlug",
    c.created_by_id as "createdById",
    c.created_at as "createdAt",
    cb.username as "createdByUsername",
    cb.name as "createdByName",
    (select count(*)::int from content.community_members m where m.community_id = c.id) as "memberCount",
    (select count(*)::int from content.community_articles ca where ca.community_id = c.id) as "articleCount"
  from content.communities c
  left join content.topics t on t.id = c.topic_id
  left join content.contributors cb on cb.id = c.created_by_id
`

const MEMBER_SELECT = `
  select
    m.community_id as "communityId",
    m.contributor_id as "contributorId",
    m.role,
    m.joined_at as "joinedAt",
    c.username,
    c.name,
    c.owner_address as "ownerAddress"
  from content.community_members m
  join content.contributors c on c.id = m.contributor_id
`

const CURATED_SELECT = `
  select
    ca.community_id as "communityId",
    ca.article_id as "articleId",
    a.slug as "articleSlug",
    r.title,
    r.summary,
    r.tags,
    ca.added_by_id as "addedById",
    ca.added_at as "addedAt",
    ca.flagged_at as "flaggedAt",
    ca.flagged_by_id as "flaggedById",
    ca.reviewed_at as "reviewedAt",
    ca.reviewed_by_id as "reviewedById",
    ca.review_note as "reviewNote",
    ab.username as "addedByUsername",
    ab.name as "addedByName"
  from content.community_articles ca
  join content.articles a on a.id = ca.article_id
  join content.article_revisions r on r.id = a.current_revision_id
  left join content.contributors ab on ab.id = ca.added_by_id
`

export async function insertCommunity(db, community) {
  const result = await db.query(
    `insert into content.communities (slug, name, description, topic_id, created_by_id)
     values ($1, $2, $3, $4::uuid, $5::uuid)
     returning id`,
    [community.slug, community.name, community.description || '', community.topicId || null, community.createdById],
  )
  return result.rows[0]
}

export async function getCommunityBySlug(db, slug) {
  const result = await db.query(`${COMMUNITY_SELECT} where c.slug = $1 limit 1`, [slug])
  return result.rows[0] || null
}

export async function getCommunityById(db, id) {
  const result = await db.query(`${COMMUNITY_SELECT} where c.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function listCommunities(db, { cursor, limit = 20 } = {}) {
  const clauses = []
  const params = []
  if (cursor) {
    params.push(cursor.createdAt, cursor.id)
    clauses.push(`(c.created_at, c.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
  }
  params.push(limit + 1)
  const result = await db.query(
    `${COMMUNITY_SELECT}
     ${clauses.length ? `where ${clauses.join(' and ')}` : ''}
     order by c.created_at desc, c.id desc
     limit $${params.length}`,
    params,
  )
  return result.rows
}

export async function listCommunitiesForContributor(db, contributorId) {
  const result = await db.query(
    `select s.*, m.role as "viewerRole"
       from (${COMMUNITY_SELECT}) s
       join content.community_members m on m.community_id = s.id and m.contributor_id = $1::uuid
       order by m.joined_at desc`,
    [contributorId],
  )
  return result.rows
}

export async function getMembership(db, communityId, contributorId) {
  const result = await db.query(
    `select community_id as "communityId", contributor_id as "contributorId", role, joined_at as "joinedAt"
       from content.community_members
      where community_id = $1::uuid and contributor_id = $2::uuid limit 1`,
    [communityId, contributorId],
  )
  return result.rows[0] || null
}

export async function insertMember(db, communityId, contributorId, role = 'member') {
  const result = await db.query(
    `insert into content.community_members (community_id, contributor_id, role)
     values ($1::uuid, $2::uuid, $3)
     on conflict (community_id, contributor_id) do nothing
     returning contributor_id as "contributorId", role`,
    [communityId, contributorId, role],
  )
  return result.rows[0] || null
}

export async function deleteMember(db, communityId, contributorId) {
  const result = await db.query(
    `delete from content.community_members
      where community_id = $1::uuid and contributor_id = $2::uuid
      returning contributor_id as "contributorId"`,
    [communityId, contributorId],
  )
  return result.rows[0] || null
}

export async function updateMemberRole(db, communityId, contributorId, role) {
  const result = await db.query(
    `update content.community_members set role = $3
      where community_id = $1::uuid and contributor_id = $2::uuid
      returning contributor_id as "contributorId", role`,
    [communityId, contributorId, role],
  )
  return result.rows[0] || null
}

export async function listMembers(db, communityId, { limit = 100 } = {}) {
  const result = await db.query(
    `${MEMBER_SELECT}
     where m.community_id = $1::uuid
     order by case m.role when 'steward' then 0 else 1 end, m.joined_at asc
     limit $2`,
    [communityId, limit],
  )
  return result.rows
}

export async function addCommunityArticle(db, { communityId, articleId, addedById }) {
  const result = await db.query(
    `insert into content.community_articles (community_id, article_id, added_by_id)
     values ($1::uuid, $2::uuid, $3::uuid)
     on conflict (community_id, article_id) do nothing
     returning article_id as "articleId"`,
    [communityId, articleId, addedById],
  )
  return result.rows[0] || null
}

export async function removeCommunityArticle(db, communityId, articleId) {
  const result = await db.query(
    `delete from content.community_articles
      where community_id = $1::uuid and article_id = $2::uuid
      returning article_id as "articleId"`,
    [communityId, articleId],
  )
  return result.rows[0] || null
}

export async function listCommunityArticles(db, communityId, { cursor, limit = 20 } = {}) {
  const clauses = ['ca.community_id = $1::uuid']
  const params = [communityId]
  if (cursor) {
    params.push(cursor.addedAt, cursor.articleId)
    clauses.push(`(ca.added_at, ca.article_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
  }
  params.push(limit + 1)
  const result = await db.query(
    `${CURATED_SELECT}
     where ${clauses.join(' and ')}
     order by ca.added_at desc, ca.article_id desc
     limit $${params.length}`,
    params,
  )
  return result.rows
}

export async function getCommunityArticle(db, communityId, articleId) {
  const result = await db.query(
    `${CURATED_SELECT}
     where ca.community_id = $1::uuid and ca.article_id = $2::uuid limit 1`,
    [communityId, articleId],
  )
  return result.rows[0] || null
}

export async function flagCommunityArticle(db, { communityId, articleId, flaggedById }) {
  const result = await db.query(
    `update content.community_articles
        set flagged_at = now(), flagged_by_id = $3::uuid, reviewed_at = null, reviewed_by_id = null, review_note = null
      where community_id = $1::uuid and article_id = $2::uuid
      returning article_id as "articleId"`,
    [communityId, articleId, flaggedById],
  )
  return result.rows[0] || null
}

export async function reviewCommunityArticle(db, { communityId, articleId, reviewedById, note }) {
  const result = await db.query(
    `update content.community_articles
        set reviewed_at = now(), reviewed_by_id = $3::uuid, review_note = $4,
            flagged_at = null, flagged_by_id = null
      where community_id = $1::uuid and article_id = $2::uuid
      returning article_id as "articleId"`,
    [communityId, articleId, reviewedById, note || null],
  )
  return result.rows[0] || null
}

export async function listCommunityReviewQueue(db, communityId, { limit = 100 } = {}) {
  const result = await db.query(
    `${CURATED_SELECT}
     where ca.community_id = $1::uuid and ca.flagged_at is not null
     order by ca.flagged_at asc
     limit $2`,
    [communityId, limit],
  )
  return result.rows
}
