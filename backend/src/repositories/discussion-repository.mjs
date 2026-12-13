const DISCUSSION_COLUMNS = `
  d.id,
  d.article_id as "articleId",
  d.revision_id as "revisionId",
  d.parent_id as "parentId",
  d.author_contributor_id as "authorContributorId",
  d.author_address as "authorAddress",
  d.body,
  d.status,
  d.created_at as "createdAt",
  d.updated_at as "updatedAt",
  a.slug as "articleSlug",
  c.username as "authorUsername",
  c.name as "authorName"
`

const DISCUSSION_FROM = `
  from content.article_discussions d
  join content.articles a on a.id = d.article_id
  left join content.contributors c on c.id = d.author_contributor_id
`

export async function listDiscussionsForArticle(db, articleId, { limit = 100 } = {}) {
  const result = await db.query(
    `select ${DISCUSSION_COLUMNS} ${DISCUSSION_FROM}
      where d.article_id = $1::uuid and d.status <> 'hidden'
      order by d.created_at asc limit $2`,
    [articleId, limit],
  )
  return result.rows
}

export async function getDiscussion(db, id) {
  const result = await db.query(
    `select d.id, d.article_id as "articleId", d.revision_id as "revisionId",
            d.parent_id as "parentId", d.author_contributor_id as "authorContributorId",
            d.author_address as "authorAddress", d.body, d.status,
            a.slug as "articleSlug"
       from content.article_discussions d
       join content.articles a on a.id = d.article_id
      where d.id = $1::uuid limit 1`,
    [id],
  )
  return result.rows[0] || null
}

export async function getDiscussionParent(db, articleId, parentId) {
  const result = await db.query(
    `select id, article_id as "articleId", status from content.article_discussions
      where id = $1::uuid limit 1`,
    [parentId],
  )
  const row = result.rows[0]
  if (!row || row.articleId !== articleId || row.status === 'hidden') return null
  return row
}

export async function insertDiscussion(db, { articleId, revisionId, parentId, authorContributorId, authorAddress, body }) {
  const result = await db.query(
    `insert into content.article_discussions
       (article_id, revision_id, parent_id, author_contributor_id, author_address, body)
     values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6)
     returning id`,
    [articleId, revisionId, parentId, authorContributorId, authorAddress, body],
  )
  return result.rows[0].id
}

// Soft delete: only the author may flip their own comment to 'deleted'.
export async function softDeleteDiscussion(db, { id, authorAddress, authorContributorId }) {
  const result = await db.query(
    `update content.article_discussions
        set status = 'deleted', updated_at = now()
      where id = $1::uuid and status = 'visible'
        and (author_address = $2 or ($3::uuid is not null and author_contributor_id = $3::uuid))
      returning id`,
    [id, authorAddress, authorContributorId],
  )
  return result.rows[0] || null
}

export async function insertDiscussionReport(db, { discussionId, reporterContributorId, reporterAddress, reason, details }) {
  const result = await db.query(
    `insert into content.discussion_reports
       (discussion_id, reporter_contributor_id, reporter_address, reason, details)
     values ($1::uuid, $2::uuid, $3, $4, $5)
     returning id`,
    [discussionId, reporterContributorId, reporterAddress, reason, details],
  )
  return result.rows[0].id
}

export async function getArticleAuthorAddress(db, articleId) {
  const result = await db.query(
    `select c.owner_address as "ownerAddress", c.id as "contributorId", c.username
       from content.articles a
       join content.article_revisions r on r.id = a.current_revision_id
       join content.contributors c on c.id = r.author_id
      where a.id = $1::uuid limit 1`,
    [articleId],
  )
  return result.rows[0] || null
}
