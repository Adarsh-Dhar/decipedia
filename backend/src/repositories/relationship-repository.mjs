const RELATION_COLUMNS = `
  rel.id,
  rel.source_article_id as "sourceArticleId",
  rel.target_article_id as "targetArticleId",
  rel.relation_type as "relationType",
  rel.status,
  rel.created_by as "createdBy",
  rel.decided_by as "decidedBy",
  rel.decided_at as "decidedAt",
  rel.created_at as "createdAt",
  sa.slug as "sourceSlug",
  ta.slug as "targetSlug",
  sc.username as "sourceAuthorUsername",
  tc.username as "targetAuthorUsername"
`

const RELATION_FROM = `
  from content.article_relations rel
  join content.articles sa on sa.id = rel.source_article_id
  join content.articles ta on ta.id = rel.target_article_id
  left join content.article_revisions sr on sr.id = sa.current_revision_id
  left join content.article_revisions tr on tr.id = ta.current_revision_id
  left join content.contributors sc on sc.id = sr.author_id
  left join content.contributors tc on tc.id = tr.author_id
`

export async function listRelationsForArticle(db, articleId, { status = 'accepted' } = {}) {
  const result = await db.query(
    `select ${RELATION_COLUMNS} ${RELATION_FROM}
      where (rel.source_article_id = $1::uuid or rel.target_article_id = $1::uuid)
        and rel.status = $2
      order by rel.created_at desc`,
    [articleId, status],
  )
  return result.rows
}

// Proposed relations for an article, including the author ids needed to
// decide whether the caller may act on them.
export async function listProposedRelationsForArticle(db, articleId) {
  const result = await db.query(
    `select ${RELATION_COLUMNS},
            sr.author_id as "sourceAuthorId", tr.author_id as "targetAuthorId"
       ${RELATION_FROM}
      where (rel.source_article_id = $1::uuid or rel.target_article_id = $1::uuid)
        and rel.status = 'proposed'
      order by rel.created_at desc`,
    [articleId],
  )
  return result.rows
}

export async function getRelation(db, id) {
  const result = await db.query(
    `select rel.id, rel.source_article_id as "sourceArticleId",
            rel.target_article_id as "targetArticleId", rel.relation_type as "relationType",
            rel.status, rel.created_by as "createdBy", rel.proposer_address as "proposerAddress",
            rel.decided_by as "decidedBy",
            sa.slug as "sourceSlug", ta.slug as "targetSlug",
            sr.author_id as "sourceAuthorId", tr.author_id as "targetAuthorId"
       from content.article_relations rel
       join content.articles sa on sa.id = rel.source_article_id
       join content.articles ta on ta.id = rel.target_article_id
       left join content.article_revisions sr on sr.id = sa.current_revision_id
       left join content.article_revisions tr on tr.id = ta.current_revision_id
      where rel.id = $1::uuid limit 1`,
    [id],
  )
  return result.rows[0] || null
}

export async function findRelation(db, { sourceArticleId, targetArticleId, relationType, statuses }) {
  const result = await db.query(
    `select id, status from content.article_relations
      where source_article_id = $1::uuid and target_article_id = $2::uuid
        and relation_type = $3 and status = any($4::text[])
      limit 1`,
    [sourceArticleId, targetArticleId, relationType, statuses],
  )
  return result.rows[0] || null
}

export async function insertRelation(db, { sourceArticleId, targetArticleId, relationType, createdBy, proposerAddress }) {
  const result = await db.query(
    `insert into content.article_relations
       (source_article_id, target_article_id, relation_type, created_by, proposer_address)
     values ($1::uuid, $2::uuid, $3, $4::uuid, $5)
     returning id`,
    [sourceArticleId, targetArticleId, relationType, createdBy, proposerAddress],
  )
  return result.rows[0].id
}

export async function decideRelation(db, { id, status, decidedBy }) {
  const result = await db.query(
    `update content.article_relations
        set status = $2, decided_by = $3::uuid, decided_at = now()
      where id = $1::uuid and status = 'proposed'
      returning id, status`,
    [id, status, decidedBy],
  )
  return result.rows[0] || null
}

// Bounded breadth-first traversal over accepted relations for the graph API.
export async function fetchGraphNeighborhood(db, { articleId, depth = 1, maxNodes = 50 }) {
  const nodes = new Map()
  const edges = new Map()
  const visited = new Set([articleId])
  let frontier = [articleId]

  const articleRows = await db.query(
    `select a.id, a.slug, r.title, t.name as "topicName", t.slug as "topicSlug"
       from content.articles a
       join content.article_revisions r on r.id = a.current_revision_id
       left join content.topics t on t.id = r.topic_id
      where a.id = any($1::uuid[]) and a.status = 'published'`,
    [frontier],
  )
  for (const row of articleRows.rows) {
    nodes.set(row.id, { id: row.id, slug: row.slug, title: row.title, topicName: row.topicName || null, topicSlug: row.topicSlug || null })
  }

  for (let level = 0; level < depth && frontier.length && nodes.size < maxNodes; level += 1) {
    const result = await db.query(
      `select rel.id, rel.source_article_id as "sourceArticleId",
              rel.target_article_id as "targetArticleId", rel.relation_type as "relationType",
              sa.slug as "sourceSlug", ta.slug as "targetSlug", sa.status as "sourceStatus", ta.status as "targetStatus"
         from content.article_relations rel
         join content.articles sa on sa.id = rel.source_article_id
         join content.articles ta on ta.id = rel.target_article_id
        where rel.status = 'accepted'
          and (rel.source_article_id = any($1::uuid[]) or rel.target_article_id = any($1::uuid[]))`,
      [frontier],
    )
    const next = []
    for (const edge of result.rows) {
      // Edges can resurface at deeper levels (a neighbor of a neighbor may
      // relate back); keep each relation only once.
      if (!edges.has(edge.id)) {
        edges.set(edge.id, {
          id: edge.id,
          source: edge.sourceArticleId,
          target: edge.targetArticleId,
          sourceSlug: edge.sourceSlug,
          targetSlug: edge.targetSlug,
          relationType: edge.relationType,
        })
      }
      for (const [id, slug, status] of [[edge.sourceArticleId, edge.sourceSlug, edge.sourceStatus], [edge.targetArticleId, edge.targetSlug, edge.targetStatus]]) {
        if (status !== 'published' || nodes.has(id) || visited.has(id)) continue
        if (nodes.size >= maxNodes) break
        visited.add(id)
        nodes.set(id, { id, slug, title: slug, topicName: null, topicSlug: null })
        next.push(id)
      }
    }
    frontier = next
  }

  // Fill in titles for nodes discovered without a join.
  const missing = [...nodes.values()].filter((node) => node.title === node.slug)
  if (missing.length) {
    const titles = await db.query(
      `select a.id, r.title, t.name as "topicName", t.slug as "topicSlug"
         from content.articles a
         join content.article_revisions r on r.id = a.current_revision_id
         left join content.topics t on t.id = r.topic_id
        where a.id = any($1::uuid[])`,
      [missing.map((node) => node.id)],
    )
    const byId = new Map(titles.rows.map((row) => [row.id, row]))
    for (const node of nodes.values()) {
      const row = byId.get(node.id)
      if (row) {
        node.title = row.title
        node.topicName = row.topicName || null
        node.topicSlug = row.topicSlug || null
      }
    }
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()] }
}
