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

const REPORT_COLUMNS = `
  r.id,
  r.discussion_id as "discussionId",
  r.reason,
  r.details,
  r.status,
  r.resolved_by_address as "resolvedByAddress",
  r.resolved_at as "resolvedAt",
  r.resolution_note as "resolutionNote",
  r.created_at as "createdAt",
  d.article_id as "articleId",
  d.body as "discussionBody",
  d.status as "discussionStatus",
  a.slug as "articleSlug",
  reporter.username as "reporterUsername",
  reporter.name as "reporterName"
`

const REPORT_FROM = `
  from content.discussion_reports r
  join content.article_discussions d on d.id = r.discussion_id
  join content.articles a on a.id = d.article_id
  left join content.contributors reporter on reporter.id = r.reporter_contributor_id
`

export async function isModerator(db, ownerAddress) {
  const result = await db.query(
    `select 1 from content.moderators where owner_address = $1 limit 1`,
    [ownerAddress],
  )
  return result.rows.length > 0
}

export async function listDiscussionReports(db, { status = 'open', limit = 50 } = {}) {
  const clauses = []
  const params = []
  if (status !== 'all') {
    params.push(status)
    clauses.push(`r.status = $${params.length}`)
  }
  params.push(limit)
  const result = await db.query(
    `select ${REPORT_COLUMNS} ${REPORT_FROM}
      ${clauses.length ? `where ${clauses.join(' and ')}` : ''}
      order by r.created_at desc limit $${params.length}`,
    params,
  )
  return result.rows
}

export async function getDiscussionReport(db, id) {
  const result = await db.query(
    `select ${REPORT_COLUMNS} ${REPORT_FROM} where r.id = $1::uuid limit 1`,
    [id],
  )
  return result.rows[0] || null
}

// Resolves or dismisses an open report, recording the moderator identity.
export async function transitionDiscussionReport(db, { id, status, moderatorAddress, note = null }) {
  const result = await db.query(
    `update content.discussion_reports
        set status = $2, resolved_by_address = $3, resolved_at = now(), resolution_note = $4
      where id = $1::uuid and status = 'open'
      returning id, status`,
    [id, status, moderatorAddress, note],
  )
  return result.rows[0] || null
}

// Moderator-driven visibility change. 'hidden' applies to visible comments,
// 'restored' only to hidden ones; 'deleted' comments are never revived.
export async function setDiscussionModerationStatus(db, { id, status }) {
  const allowed = status === 'hidden' ? 'visible' : 'hidden'
  const result = await db.query(
    `update content.article_discussions
        set status = $2, updated_at = now()
      where id = $1::uuid and status = $3
      returning id, status`,
    [id, status, allowed],
  )
  return result.rows[0] || null
}

export async function insertModerationAction(db, { discussionId, reportId = null, action, actorAddress }) {
  const result = await db.query(
    `insert into content.discussion_moderation_actions
       (discussion_id, report_id, action, actor_address)
     values ($1::uuid, $2::uuid, $3, $4)
     returning id`,
    [discussionId, reportId, action, actorAddress],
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
