// Reviewer qualifications: topic-scoped credentials that let operators
// require demonstrated expertise before a contributor can cast review
// verdicts (REVIEW_REQUIRE_TOPIC_QUALIFICATION=1).

export async function getQualification(db, contributorId, topicId) {
  const result = await db.query(
    `select contributor_id as "contributorId", topic_id as "topicId", status,
            note, decided_by_id as "decidedById", created_at as "createdAt", decided_at as "decidedAt"
       from content.reviewer_qualifications
      where contributor_id = $1::uuid and topic_id = $2::uuid limit 1`,
    [contributorId, topicId],
  )
  return result.rows[0] || null
}

export async function upsertQualificationRequest(db, { contributorId, topicId, note }) {
  const result = await db.query(
    `insert into content.reviewer_qualifications (contributor_id, topic_id, status, note)
     values ($1::uuid, $2::uuid, 'pending', $3)
     on conflict (contributor_id, topic_id) do update
       set status = 'pending', note = excluded.note, decided_by_id = null, decided_at = null
       where content.reviewer_qualifications.status <> 'approved'
     returning contributor_id as "contributorId", topic_id as "topicId", status`,
    [contributorId, topicId, note || null],
  )
  return result.rows[0] || null
}

export async function decideQualification(db, { contributorId, topicId, status, decidedById }) {
  const result = await db.query(
    `update content.reviewer_qualifications
        set status = $3, decided_by_id = $4::uuid, decided_at = now()
      where contributor_id = $1::uuid and topic_id = $2::uuid
        and (status = 'pending' or ($3 = 'revoked' and status = 'approved'))
      returning contributor_id as "contributorId", topic_id as "topicId", status`,
    [contributorId, topicId, status, decidedById],
  )
  return result.rows[0] || null
}

// Qualification rows for a set of contributors on one topic — batch lookup
// for the transparency index's reviewer-reliability dimension.
export async function listQualificationsForTopic(db, contributorIds, topicId) {
  if (!contributorIds.length || !topicId) return []
  const result = await db.query(
    `select contributor_id as "contributorId", status
       from content.reviewer_qualifications
      where contributor_id = any($1::uuid[]) and topic_id = $2::uuid`,
    [contributorIds, topicId],
  )
  return result.rows
}

export async function listQualificationsForContributor(db, contributorId) {
  const result = await db.query(
    `select q.contributor_id as "contributorId", q.topic_id as "topicId",
            t.slug as "topicSlug", t.name as "topicName",
            q.status, q.note, q.created_at as "createdAt", q.decided_at as "decidedAt",
            dc.username as "decidedByUsername", dc.name as "decidedByName"
       from content.reviewer_qualifications q
       join content.topics t on t.id = q.topic_id
       left join content.contributors dc on dc.id = q.decided_by_id
      where q.contributor_id = $1::uuid
      order by q.created_at desc`,
    [contributorId],
  )
  return result.rows
}

export async function listPendingQualifications(db, { limit = 100, topicIds = null } = {}) {
  const clauses = [`q.status = 'pending'`]
  const params = []
  if (Array.isArray(topicIds)) {
    if (topicIds.length === 0) return []
    params.push(topicIds)
    clauses.push(`q.topic_id = any($${params.length}::uuid[])`)
  }
  params.push(limit)
  const result = await db.query(
    `select q.contributor_id as "contributorId", q.topic_id as "topicId",
            t.slug as "topicSlug", t.name as "topicName",
            q.note, q.created_at as "createdAt",
            c.username, c.name
       from content.reviewer_qualifications q
       join content.topics t on t.id = q.topic_id
       join content.contributors c on c.id = q.contributor_id
      where ${clauses.join(' and ')}
      order by q.created_at asc
      limit $${params.length}`,
    params,
  )
  return result.rows
}

export async function listApprovedTopicIdsForContributor(db, contributorId) {
  const result = await db.query(
    `select topic_id as "topicId" from content.reviewer_qualifications
      where contributor_id = $1::uuid and status = 'approved'`,
    [contributorId],
  )
  return result.rows.map((row) => row.topicId)
}

export async function listApprovedReviewersForTopic(db, topicId, { limit = 100 } = {}) {
  const result = await db.query(
    `select q.contributor_id as "contributorId",
            c.username, c.name, c.reputation_score as "reputationScore",
            q.decided_at as "decidedAt"
       from content.reviewer_qualifications q
       join content.contributors c on c.id = q.contributor_id
      where q.topic_id = $1::uuid and q.status = 'approved'
      order by q.decided_at asc nulls last
      limit $2`,
    [topicId, limit],
  )
  return result.rows
}

export async function revokeAllQualificationsForContributor(db, contributorId, decidedById) {
  const result = await db.query(
    `update content.reviewer_qualifications
        set status = 'revoked', decided_by_id = $2::uuid, decided_at = now()
      where contributor_id = $1::uuid and status in ('pending', 'approved')
      returning contributor_id as "contributorId", topic_id as "topicId", status`,
    [contributorId, decidedById],
  )
  return result.rows
}

export async function isQualifiedReviewer(db, contributorId, topicId) {
  const result = await db.query(
    `select 1 from content.reviewer_qualifications
      where contributor_id = $1::uuid and topic_id = $2::uuid and status = 'approved' limit 1`,
    [contributorId, topicId],
  )
  return result.rows.length > 0
}

// Append-only audit trail for qualification lifecycle events.
export async function insertQualificationEvent(db, event) {
  await db.query(
    `insert into content.reviewer_qualification_events
       (contributor_id, topic_id, from_status, to_status, actor_contributor_id, reason)
     values ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6)`,
    [event.contributorId, event.topicId, event.fromStatus || null, event.toStatus,
     event.actorContributorId || null, event.reason || null],
  )
}

export async function listQualificationEvents(db, { contributorId, topicId, limit = 100 } = {}) {
  const clauses = []
  const params = []
  if (contributorId) { params.push(contributorId); clauses.push(`e.contributor_id = $${params.length}::uuid`) }
  if (topicId) { params.push(topicId); clauses.push(`e.topic_id = $${params.length}::uuid`) }
  params.push(limit)
  const result = await db.query(
    `select e.id, e.contributor_id as "contributorId", e.topic_id as "topicId",
            e.from_status as "fromStatus", e.to_status as "toStatus",
            e.actor_contributor_id as "actorContributorId", e.reason,
            e.created_at as "createdAt",
            t.slug as "topicSlug", t.name as "topicName",
            ac.username as "actorUsername", ac.name as "actorName"
       from content.reviewer_qualification_events e
       join content.topics t on t.id = e.topic_id
       left join content.contributors ac on ac.id = e.actor_contributor_id
      ${clauses.length ? `where ${clauses.join(' and ')}` : ''}
      order by e.created_at desc, e.id desc
      limit $${params.length}`,
    params,
  )
  return result.rows
}
