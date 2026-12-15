import { decodeCursor, encodeCursor } from '../pagination/cursor.mjs'

const REVISION_SELECT = `
  select
    rv.id,
    rv.article_id as "articleId",
    a.slug as "articleSlug",
    rv.revision_number as "revisionNumber",
    rv.author_id as "authorId",
    rv.title,
    rv.summary,
    rv.topic_id as "topicId",
    t.name as "topic",
    rv.tags,
    rv.content,
    rv.reference_urls as "referenceUrls",
    rv.revision_summary as "revisionSummary",
    rv.content_hash as "contentHash",
    rv.previous_content_hash as "previousContentHash",
    rv.transaction_hash as "transactionHash",
    rv.verification_status as "verificationStatus",
    rv.created_at as "revisionCreatedAt",
    rv.created_at::text as "revisionCursor",
    c.username as "authorUsername",
    c.name as "author",
    c.wallet_address as "authorWalletAddress"
  from content.article_revisions rv
  join content.articles a on a.id = rv.article_id
  left join content.topics t on t.id = rv.topic_id
  left join content.contributors c on c.id = rv.author_id
`

export async function listRevisions(db, articleId, { cursor: rawCursor, limit = 20 }) {
  const cursor = decodeCursor(rawCursor, 'revisions')
  const params = [articleId]
  let clause = ''
  if (cursor) {
    params.push(cursor.v, cursor.id)
    clause = ` and (rv.revision_number < $${params.length - 1}::int or (rv.revision_number = $${params.length - 1}::int and rv.id < $${params.length}::uuid))`
  }
  params.push(limit + 1)
  const result = await db.query(
    `${REVISION_SELECT}
     where rv.article_id = $1::uuid${clause}
     order by rv.revision_number desc, rv.id desc
     limit $${params.length}`,
    params,
  )
  const rows = result.rows.slice(0, limit)
  const last = rows[rows.length - 1]
  const nextCursor = result.rows.length > limit && last
    ? encodeCursor({ k: 'revisions', v: last.revisionNumber, id: last.id })
    : null
  return { rows, nextCursor }
}

export async function revisionExistsForArticle(db, articleId, revisionId) {
  const result = await db.query(
    `select 1 from content.article_revisions where article_id = $1::uuid and id = $2::uuid limit 1`,
    [articleId, revisionId],
  )
  return result.rows.length > 0
}

export async function getRevisionById(db, articleId, revisionId) {
  const result = await db.query(
    `${REVISION_SELECT} where rv.article_id = $1::uuid and rv.id = $2::uuid limit 1`,
    [articleId, revisionId],
  )
  return result.rows[0] || null
}

export async function listRevisionAuthorIds(db, articleId) {
  const result = await db.query(
    `select distinct author_id as "authorId"
       from content.article_revisions
      where article_id = $1::uuid and author_id is not null`,
    [articleId],
  )
  return result.rows.map((row) => row.authorId)
}

export async function getRevisionByNumber(db, articleId, revisionNumber) {
  const result = await db.query(
    `${REVISION_SELECT} where rv.article_id = $1::uuid and rv.revision_number = $2 limit 1`,
    [articleId, revisionNumber],
  )
  return result.rows[0] || null
}
