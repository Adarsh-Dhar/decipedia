// Knowledge entities: concepts, people, organizations and events, plus their
// relations and article mentions.

const ENTITY_SELECT = `
  select
    e.id,
    e.type,
    e.slug,
    e.name,
    e.description,
    e.created_by_id as "createdById",
    e.created_at as "createdAt",
    e.updated_at as "updatedAt",
    cb.username as "createdByUsername",
    cb.name as "createdByName",
    (select count(*)::int from content.article_entities ae where ae.entity_id = e.id) as "articleCount",
    (select count(*)::int from content.entity_relations er
      where (er.source_entity_id = e.id or er.target_entity_id = e.id) and er.status = 'accepted') as "relationCount"
  from content.entities e
  left join content.contributors cb on cb.id = e.created_by_id
`

const RELATION_SELECT = `
  select
    er.id,
    er.source_entity_id as "sourceEntityId",
    er.target_entity_id as "targetEntityId",
    se.slug as "sourceSlug",
    se.name as "sourceName",
    se.type as "sourceType",
    te.slug as "targetSlug",
    te.name as "targetName",
    te.type as "targetType",
    er.relation_type as "relationType",
    er.status,
    er.created_by_id as "createdById",
    er.decided_by_id as "decidedById",
    er.created_at as "createdAt",
    er.decided_at as "decidedAt",
    sc.username as "createdByUsername",
    sc.name as "createdByName"
  from content.entity_relations er
  join content.entities se on se.id = er.source_entity_id
  join content.entities te on te.id = er.target_entity_id
  left join content.contributors sc on sc.id = er.created_by_id
`

const LINK_SELECT = `
  select
    ae.article_id as "articleId",
    a.slug as "articleSlug",
    r.title,
    ae.entity_id as "entityId",
    e.slug as "entitySlug",
    e.name as "entityName",
    e.type as "entityType",
    ae.role,
    ae.created_at as "createdAt"
  from content.article_entities ae
  join content.articles a on a.id = ae.article_id
  join content.article_revisions r on r.id = a.current_revision_id
  join content.entities e on e.id = ae.entity_id
`

export async function insertEntity(db, entity) {
  const result = await db.query(
    `insert into content.entities (type, slug, name, description, created_by_id)
     values ($1, $2, $3, $4, $5::uuid)
     returning id`,
    [entity.type, entity.slug, entity.name, entity.description || '', entity.createdById || null],
  )
  return result.rows[0]?.id || null
}

export async function getEntityBySlug(db, slug) {
  const result = await db.query(`${ENTITY_SELECT} where e.slug = $1 limit 1`, [slug])
  return result.rows[0] || null
}

export async function getEntityById(db, id) {
  const result = await db.query(`${ENTITY_SELECT} where e.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function getEntityByName(db, { type, name }) {
  const result = await db.query(
    `${ENTITY_SELECT} where e.type = $1 and lower(e.name) = lower($2) limit 1`,
    [type, name],
  )
  return result.rows[0] || null
}

export async function listEntities(db, { type, q, cursor, limit = 20 } = {}) {
  const clauses = []
  const params = []
  if (type) { params.push(type); clauses.push(`e.type = $${params.length}`) }
  if (q) {
    params.push(`%${q}%`)
    clauses.push(`(e.name ilike $${params.length} or e.description ilike $${params.length})`)
  }
  if (cursor) {
    params.push(cursor.createdAt, cursor.id)
    clauses.push(`(e.created_at, e.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`)
  }
  params.push(limit + 1)
  const result = await db.query(
    `${ENTITY_SELECT}
     ${clauses.length ? `where ${clauses.join(' and ')}` : ''}
     order by e.created_at desc, e.id desc
     limit $${params.length}`,
    params,
  )
  return result.rows
}

export async function updateEntity(db, { id, name, description }) {
  const result = await db.query(
    `update content.entities
        set name = coalesce($2, name), description = coalesce($3, description), updated_at = now()
      where id = $1::uuid
      returning id`,
    [id, name ?? null, description ?? null],
  )
  return result.rows[0] || null
}

export async function insertEntityRelation(db, relation) {
  const result = await db.query(
    `insert into content.entity_relations
       (source_entity_id, target_entity_id, relation_type, created_by_id)
     values ($1::uuid, $2::uuid, $3, $4::uuid)
     returning id`,
    [relation.sourceEntityId, relation.targetEntityId, relation.relationType, relation.createdById || null],
  )
  return result.rows[0]?.id || null
}

export async function getEntityRelation(db, id) {
  const result = await db.query(`${RELATION_SELECT} where er.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function findEntityRelation(db, { sourceEntityId, targetEntityId, relationType }) {
  const result = await db.query(
    `${RELATION_SELECT}
     where er.source_entity_id = $1::uuid and er.target_entity_id = $2::uuid
       and er.relation_type = $3 and er.status in ('proposed', 'accepted')
     limit 1`,
    [sourceEntityId, targetEntityId, relationType],
  )
  return result.rows[0] || null
}

export async function decideEntityRelation(db, { id, status, decidedById }) {
  const result = await db.query(
    `update content.entity_relations
        set status = $2, decided_by_id = $3::uuid, decided_at = now()
      where id = $1::uuid and status = 'proposed'
      returning id`,
    [id, status, decidedById],
  )
  return result.rows[0] || null
}

export async function listEntityRelations(db, entityId, { status } = {}) {
  const clauses = ['(er.source_entity_id = $1::uuid or er.target_entity_id = $1::uuid)']
  const params = [entityId]
  if (status) { params.push(status); clauses.push(`er.status = $${params.length}`) }
  const result = await db.query(
    `${RELATION_SELECT} where ${clauses.join(' and ')}
     order by er.created_at desc limit 200`,
    params,
  )
  return result.rows
}

export async function linkArticleEntity(db, { articleId, entityId, role, createdById }) {
  const result = await db.query(
    `insert into content.article_entities (article_id, entity_id, role, created_by_id)
     values ($1::uuid, $2::uuid, $3, $4::uuid)
     on conflict (article_id, entity_id) do update set role = excluded.role
     returning article_id as "articleId", entity_id as "entityId"`,
    [articleId, entityId, role, createdById || null],
  )
  return result.rows[0] || null
}

export async function unlinkArticleEntity(db, { articleId, entityId }) {
  const result = await db.query(
    `delete from content.article_entities
      where article_id = $1::uuid and entity_id = $2::uuid
      returning article_id as "articleId"`,
    [articleId, entityId],
  )
  return result.rows[0] || null
}

export async function listArticleEntities(db, articleId) {
  const result = await db.query(
    `${LINK_SELECT} where ae.article_id = $1::uuid order by ae.role, e.name`,
    [articleId],
  )
  return result.rows
}

export async function listEntitiesForArticle(db, articleId) {
  return listArticleEntities(db, articleId)
}

export async function listArticlesForEntity(db, entityId, { limit = 50 } = {}) {
  const result = await db.query(
    `${LINK_SELECT} where ae.entity_id = $1::uuid order by a.updated_at desc limit $2`,
    [entityId, limit],
  )
  return result.rows
}

// Graph export: entities with accepted relations and article links for the
// knowledge-graph endpoint.
export async function fetchEntityGraph(db, { limit = 100 } = {}) {
  const entities = await db.query(
    `${ENTITY_SELECT} order by e.created_at desc limit $1`,
    [limit],
  )
  const relations = await db.query(
    `${RELATION_SELECT} where er.status = 'accepted' limit $1`,
    [limit * 4],
  )
  const links = await db.query(
    `${LINK_SELECT} order by ae.created_at desc limit $1`,
    [limit * 4],
  )
  return { entities: entities.rows, relations: relations.rows, links: links.rows }
}
