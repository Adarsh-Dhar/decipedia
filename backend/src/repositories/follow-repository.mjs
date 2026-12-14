// Watchlists: article and contributor follows. Mirrors account_topic_follows.

export async function listAccountArticleFollows(db, ownerAddress) {
  const result = await db.query(
    `select f.article_id as "articleId", a.slug as "articleSlug",
            r.title, r.summary, r.tags, f.created_at as "followedAt"
       from content.account_article_follows f
       join content.articles a on a.id = f.article_id
       join content.article_revisions r on r.id = a.current_revision_id
      where f.owner_address = $1
      order by f.created_at desc`,
    [ownerAddress],
  )
  return result.rows
}

export async function followAccountArticle(db, ownerAddress, articleId) {
  const result = await db.query(
    `insert into content.account_article_follows (owner_address, article_id)
     values ($1, $2::uuid)
     on conflict (owner_address, article_id) do nothing
     returning article_id as "articleId"`,
    [ownerAddress, articleId],
  )
  return result.rows[0] || null
}

export async function unfollowAccountArticle(db, ownerAddress, articleId) {
  const result = await db.query(
    `delete from content.account_article_follows
      where owner_address = $1 and article_id = $2::uuid
      returning article_id as "articleId"`,
    [ownerAddress, articleId],
  )
  return result.rows[0] || null
}

export async function listAccountContributorFollows(db, ownerAddress) {
  const result = await db.query(
    `select f.contributor_id as "contributorId", c.username, c.name, c.bio,
            f.created_at as "followedAt"
       from content.account_contributor_follows f
       join content.contributors c on c.id = f.contributor_id
      where f.owner_address = $1 and c.is_public = true
      order by f.created_at desc`,
    [ownerAddress],
  )
  return result.rows
}

export async function followAccountContributor(db, ownerAddress, contributorId) {
  const result = await db.query(
    `insert into content.account_contributor_follows (owner_address, contributor_id)
     values ($1, $2::uuid)
     on conflict (owner_address, contributor_id) do nothing
     returning contributor_id as "contributorId"`,
    [ownerAddress, contributorId],
  )
  return result.rows[0] || null
}

export async function unfollowAccountContributor(db, ownerAddress, contributorId) {
  const result = await db.query(
    `delete from content.account_contributor_follows
      where owner_address = $1 and contributor_id = $2::uuid
      returning contributor_id as "contributorId"`,
    [ownerAddress, contributorId],
  )
  return result.rows[0] || null
}

export async function isArticleFollowed(db, ownerAddress, articleId) {
  const result = await db.query(
    `select 1 from content.account_article_follows
      where owner_address = $1 and article_id = $2::uuid limit 1`,
    [ownerAddress, articleId],
  )
  return result.rows.length > 0
}

export async function isContributorFollowed(db, ownerAddress, contributorId) {
  const result = await db.query(
    `select 1 from content.account_contributor_follows
      where owner_address = $1 and contributor_id = $2::uuid limit 1`,
    [ownerAddress, contributorId],
  )
  return result.rows.length > 0
}

// Digest source data: recent revisions on articles the owner follows, plus
// recent revisions authored by contributors the owner follows.
export async function listFollowedArticleRevisions(db, ownerAddress, { since, limit = 50 } = {}) {
  const result = await db.query(
    `select a.slug as "articleSlug", r.title, r.revision_number as "revisionNumber",
            r.revision_summary as "revisionSummary", r.created_at as "createdAt",
            cu.username as "authorUsername", cu.name as "authorName"
       from content.account_article_follows f
       join content.article_revisions r on r.article_id = f.article_id
       join content.articles a on a.id = f.article_id
       left join content.contributors cu on cu.id = r.author_id
      where f.owner_address = $1 and r.created_at >= $2::timestamptz
      order by r.created_at desc
      limit $3`,
    [ownerAddress, since, limit],
  )
  return result.rows
}

export async function listFollowedContributorRevisions(db, ownerAddress, { since, limit = 50 } = {}) {
  const result = await db.query(
    `select a.slug as "articleSlug", r.title, r.revision_number as "revisionNumber",
            r.revision_summary as "revisionSummary", r.created_at as "createdAt",
            cu.username as "authorUsername", cu.name as "authorName"
       from content.account_contributor_follows f
       join content.article_revisions r on r.author_id = f.contributor_id
       join content.articles a on a.id = r.article_id
       left join content.contributors cu on cu.id = r.author_id
      where f.owner_address = $1 and r.created_at >= $2::timestamptz
      order by r.created_at desc
      limit $3`,
    [ownerAddress, since, limit],
  )
  return result.rows
}

export async function listFollowedTopicRevisions(db, ownerAddress, { since, limit = 50 } = {}) {
  const result = await db.query(
    `select a.slug as "articleSlug", r.title, r.revision_number as "revisionNumber",
            r.revision_summary as "revisionSummary", r.created_at as "createdAt",
            cu.username as "authorUsername", cu.name as "authorName", t.name as "topicName"
       from content.account_topic_follows f
       join content.article_revisions r on r.topic_id = f.topic_id
       join content.articles a on a.id = r.article_id
       join content.topics t on t.id = f.topic_id
       left join content.contributors cu on cu.id = r.author_id
      where f.owner_address = $1 and r.created_at >= $2::timestamptz
      order by r.created_at desc
      limit $3`,
    [ownerAddress, since, limit],
  )
  return result.rows
}

export async function getDigestSend(db, ownerAddress, week) {
  const result = await db.query(
    `select owner_address as "ownerAddress", week, sent_at as "sentAt", item_count as "itemCount"
       from content.account_digest_sends
      where owner_address = $1 and week = $2::date limit 1`,
    [ownerAddress, week],
  )
  return result.rows[0] || null
}

export async function recordDigestSend(db, ownerAddress, week, itemCount) {
  await db.query(
    `insert into content.account_digest_sends (owner_address, week, item_count)
     values ($1, $2::date, $3)
     on conflict (owner_address, week) do update set sent_at = now(), item_count = excluded.item_count`,
    [ownerAddress, week, itemCount],
  )
}
