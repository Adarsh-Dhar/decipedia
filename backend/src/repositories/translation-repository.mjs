// Article translations: language tags on articles plus curated translation
// links between article pairs.

export async function setArticleLanguage(db, articleId, language) {
  const result = await db.query(
    `update content.articles set language = $2, updated_at = now()
      where id = $1::uuid returning language`,
    [articleId, language],
  )
  return result.rows[0] || null
}

export async function getArticleLanguage(db, articleId) {
  const result = await db.query(
    `select language from content.articles where id = $1::uuid limit 1`,
    [articleId],
  )
  return result.rows[0]?.language || null
}

const TRANSLATION_SELECT = `
  select
    t.article_id as "articleId",
    a.slug as "articleSlug",
    r.title,
    r.summary,
    t.language,
    t.based_on_revision_id as "basedOnRevisionId",
    t.created_by_id as "createdById",
    t.created_at as "createdAt",
    cb.username as "createdByUsername",
    cb.name as "createdByName"
  from content.article_translations t
  join content.articles a on a.id = t.translation_article_id
  join content.article_revisions r on r.id = a.current_revision_id
  left join content.contributors cb on cb.id = t.created_by_id
`

export async function insertTranslation(db, { articleId, translationArticleId, language, createdById, basedOnRevisionId }) {
  const result = await db.query(
    `insert into content.article_translations (article_id, translation_article_id, language, created_by_id, based_on_revision_id)
     values ($1::uuid, $2::uuid, $3, $4::uuid, $5::uuid)
     on conflict (article_id, translation_article_id) do update
       set language = excluded.language,
           based_on_revision_id = excluded.based_on_revision_id,
           created_by_id = excluded.created_by_id
     returning article_id as "articleId"`,
    [articleId, translationArticleId, language, createdById || null, basedOnRevisionId || null],
  )
  return result.rows[0] || null
}

export async function deleteTranslation(db, { articleId, translationArticleId }) {
  const result = await db.query(
    `delete from content.article_translations
      where article_id = $1::uuid and translation_article_id = $2::uuid
      returning article_id as "articleId"`,
    [articleId, translationArticleId],
  )
  return result.rows[0] || null
}

export async function listTranslationsForArticle(db, articleId) {
  const result = await db.query(
    `${TRANSLATION_SELECT}
     where t.article_id = $1::uuid
     order by t.language, r.title`,
    [articleId],
  )
  return result.rows
}

export async function listTranslationsPointingTo(db, articleId) {
  const result = await db.query(
    `select
       t.article_id as "articleId",
       src.slug as "articleSlug",
       sr.title,
       sr.summary,
       t.language,
       t.based_on_revision_id as "basedOnRevisionId",
       t.created_at as "createdAt",
       src.current_revision_id as "sourceCurrentRevisionId",
       cb.username as "createdByUsername",
       cb.name as "createdByName"
     from content.article_translations t
     join content.articles src on src.id = t.article_id
     join content.article_revisions sr on sr.id = src.current_revision_id
     left join content.contributors cb on cb.id = t.created_by_id
     where t.translation_article_id = $1::uuid
     order by t.language, sr.title`,
    [articleId],
  )
  return result.rows
}

export async function findTranslation(db, { articleId, translationArticleId }) {
  const result = await db.query(
    `select article_id, translation_article_id, language
       from content.article_translations
      where (article_id = $1::uuid and translation_article_id = $2::uuid)
         or (article_id = $2::uuid and translation_article_id = $1::uuid)
      limit 1`,
    [articleId, translationArticleId],
  )
  return result.rows[0] || null
}
