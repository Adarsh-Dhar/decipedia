// Collaboration workspace persistence. All functions accept a pg client or
// pool so the service can keep a save + snapshot write inside one transaction.

const WORKSPACE_SELECT = `
  select
    w.id,
    w.article_id as "articleId",
    w.base_revision_id as "baseRevisionId",
    w.owner_id as "ownerId",
    w.title,
    w.summary,
    w.topic,
    w.tags,
    w.content,
    w.reference_urls as "referenceUrls",
    w.version,
    w.status,
    w.proposal_id as "proposalId",
    w.created_at as "createdAt",
    w.updated_at as "updatedAt",
    a.slug as "articleSlug",
    br.revision_number as "baseRevisionNumber",
    oc.username as "ownerUsername",
    oc.name as "ownerName"
  from content.collaboration_workspaces w
  join content.articles a on a.id = w.article_id
  join content.article_revisions br on br.id = w.base_revision_id
  left join content.contributors oc on oc.id = w.owner_id
`

const MEMBER_SELECT = `
  select
    m.workspace_id as "workspaceId",
    m.contributor_id as "contributorId",
    m.role,
    m.status,
    m.joined_at as "joinedAt",
    m.created_at as "createdAt",
    c.username,
    c.name,
    c.owner_address as "ownerAddress"
  from content.collaboration_members m
  left join content.contributors c on c.id = m.contributor_id
`

export async function insertWorkspace(db, workspace) {
  const result = await db.query(
    `insert into content.collaboration_workspaces
       (article_id, base_revision_id, owner_id, title, summary, topic, tags, content, reference_urls)
     values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)
     returning id`,
    [
      workspace.articleId,
      workspace.baseRevisionId,
      workspace.ownerId,
      workspace.title,
      workspace.summary || '',
      workspace.topic,
      workspace.tags || [],
      workspace.content || '',
      workspace.referenceUrls || [],
    ],
  )
  return result.rows[0].id
}

export async function getWorkspace(db, id) {
  const result = await db.query(`${WORKSPACE_SELECT} where w.id = $1::uuid limit 1`, [id])
  return result.rows[0] || null
}

export async function getWorkspaceByArticleAndOwner(db, articleId, ownerId, { status = 'active' } = {}) {
  const result = await db.query(
    `${WORKSPACE_SELECT} where w.article_id = $1::uuid and w.owner_id = $2::uuid and w.status = $3 limit 1`,
    [articleId, ownerId, status],
  )
  return result.rows[0] || null
}

export async function listWorkspacesForContributor(db, contributorId, { limit = 50 } = {}) {
  const result = await db.query(
    `${WORKSPACE_SELECT}
      where w.id in (
        select workspace_id from content.collaboration_members
         where contributor_id = $1::uuid and status = 'accepted'
      )
      order by w.updated_at desc, w.id desc
      limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

export async function upsertMember(db, { workspaceId, contributorId, role = 'editor', status = 'invited' }) {
  const result = await db.query(
    `insert into content.collaboration_members (workspace_id, contributor_id, role, status, joined_at)
     values ($1::uuid, $2::uuid, $3, $4, case when $4 = 'accepted' then now() else null end)
     on conflict (workspace_id, contributor_id) do update
       set role = excluded.role,
           status = excluded.status,
           joined_at = case when excluded.status = 'accepted' then coalesce(content.collaboration_members.joined_at, now()) else content.collaboration_members.joined_at end
     returning workspace_id as "workspaceId", contributor_id as "contributorId", role, status, joined_at as "joinedAt"`,
    [workspaceId, contributorId, role, status],
  )
  return result.rows[0]
}

export async function getMember(db, workspaceId, contributorId) {
  const result = await db.query(
    `${MEMBER_SELECT} where m.workspace_id = $1::uuid and m.contributor_id = $2::uuid limit 1`,
    [workspaceId, contributorId],
  )
  return result.rows[0] || null
}

export async function listMembers(db, workspaceId, { includeRemoved = false } = {}) {
  const clause = includeRemoved ? '' : ` and m.status <> 'removed'`
  const result = await db.query(
    `${MEMBER_SELECT} where m.workspace_id = $1::uuid${clause} order by m.created_at asc, m.contributor_id asc`,
    [workspaceId],
  )
  return result.rows
}

// Compare-and-swap save: only succeeds when the workspace is still at the
// submitted version. Returns the updated row, or null on a stale version.
export async function saveWorkspaceIfCurrent(db, { id, version, title, summary, topic, tags, content, referenceUrls }) {
  const result = await db.query(
    `update content.collaboration_workspaces
        set title = $2, summary = $3, topic = $4, tags = $5, content = $6,
            reference_urls = $7, version = version + 1, updated_at = now()
      where id = $1::uuid and version = $8 and status = 'active'
      returning id, version, updated_at as "updatedAt"`,
    [id, title, summary, topic, tags, content, referenceUrls, version],
  )
  return result.rows[0] || null
}

export async function markWorkspaceSubmitted(db, { id, proposalId }) {
  const result = await db.query(
    `update content.collaboration_workspaces
        set status = 'submitted', proposal_id = $2::uuid, updated_at = now()
      where id = $1::uuid and status = 'active'
      returning id, status`,
    [id, proposalId],
  )
  return result.rows[0] || null
}

export async function markWorkspaceClosed(db, id) {
  const result = await db.query(
    `update content.collaboration_workspaces
        set status = 'closed', updated_at = now()
      where id = $1::uuid and status in ('active', 'submitted')
      returning id, status`,
    [id],
  )
  return result.rows[0] || null
}

function snapshotPayload(workspace) {
  return {
    title: workspace.title,
    summary: workspace.summary,
    topic: workspace.topic,
    tags: workspace.tags || [],
    content: workspace.content,
    referenceUrls: workspace.referenceUrls || [],
  }
}

export async function insertSnapshot(db, { workspaceId, version, editorId, workspace }) {
  const result = await db.query(
    `insert into content.collaboration_snapshots (workspace_id, version, editor_id, snapshot)
     values ($1::uuid, $2, $3::uuid, $4::jsonb)
     on conflict (workspace_id, version) do nothing
     returning id`,
    [workspaceId, version, editorId, JSON.stringify(snapshotPayload(workspace))],
  )
  return result.rows[0]?.id || null
}

const SNAPSHOT_SELECT = `
  select s.id, s.workspace_id as "workspaceId", s.version, s.editor_id as "editorId",
         s.snapshot, s.created_at as "createdAt",
         c.username as "editorUsername", c.name as "editorName"
    from content.collaboration_snapshots s
    left join content.contributors c on c.id = s.editor_id
`

export async function listSnapshots(db, workspaceId, { limit = 100 } = {}) {
  const result = await db.query(
    `${SNAPSHOT_SELECT} where s.workspace_id = $1::uuid order by s.version desc limit $2`,
    [workspaceId, limit],
  )
  return result.rows
}

export async function getSnapshot(db, workspaceId, version) {
  const result = await db.query(
    `${SNAPSHOT_SELECT} where s.workspace_id = $1::uuid and s.version = $2 limit 1`,
    [workspaceId, version],
  )
  return result.rows[0] || null
}

