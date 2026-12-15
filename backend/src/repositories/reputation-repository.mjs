// Contributor reputation events: append-only credits for reviewed work.
// Events can be invalidated (never deleted) so audit history is preserved.

export const REPUTATION_EVENT_TYPES = new Set([
  'accepted_correction',
  'source_assessment',
  'article_review',
  'verified_contribution',
  'discussion_participation',
  'accepted_proposal',
  'peer_reviewed_improvement',
])

export const REPUTATION_POINTS = {
  accepted_correction: 4,
  source_assessment: 2,
  article_review: 1,
  verified_contribution: 3,
  discussion_participation: 1,
  accepted_proposal: 2,
  peer_reviewed_improvement: 2,
}

// Anti-farming guard: at most this many countable events per contributor per
// day across all types.
const DAILY_EVENT_CAP = 40

export async function insertReputationEvent(db, event) {
  const run = async (q) => {
    // Serialize per-contributor so the daily cap cannot be exceeded by
    // concurrent requests: the advisory lock is held until the surrounding
    // transaction commits.
    await q.query(`select pg_advisory_xact_lock(hashtext($1))`, [`reputation:${event.contributorId}`])
    const result = await q.query(
      `insert into content.contributor_reputation_events
         (contributor_id, topic_id, article_id, event_type, points, actor_contributor_id, detail, idempotency_key)
       select $1::uuid, $2::uuid, $3::uuid, $4, $5, $6::uuid, $7::jsonb, $8
        where (
          select count(*) from content.contributor_reputation_events
           where contributor_id = $1::uuid
             and invalidated_at is null
             and created_at >= current_date
        ) < $9
       on conflict (idempotency_key) where idempotency_key is not null do nothing
       returning id`,
      [event.contributorId, event.topicId || null, event.articleId || null,
       event.eventType, event.points, event.actorContributorId || null,
       JSON.stringify(event.detail || {}), event.idempotencyKey || null, DAILY_EVENT_CAP],
    )
    return result.rows[0]?.id || null
  }
  if (typeof db.withTransaction === 'function') return db.withTransaction(run)
  return run(db)
}

export async function invalidateReputationEvent(db, id, { reason = null } = {}) {
  const result = await db.query(
    `update content.contributor_reputation_events
        set invalidated_at = now(), detail = detail || jsonb_build_object('invalidationReason', $2::text)
      where id = $1::uuid and invalidated_at is null
      returning id`,
    [id, reason],
  )
  return result.rows[0] || null
}

export async function listReputationEvents(db, contributorId, { limit = 100 } = {}) {
  const result = await db.query(
    `select e.id, e.contributor_id as "contributorId", e.topic_id as "topicId",
            t.slug as "topicSlug", t.name as "topic",
            e.article_id as "articleId", a.slug as "articleSlug",
            e.event_type as "eventType", e.points,
            e.actor_contributor_id as "actorContributorId",
            ac.username as "actorUsername", ac.name as "actorName",
            e.detail, e.created_at as "createdAt", e.invalidated_at as "invalidatedAt"
       from content.contributor_reputation_events e
       left join content.topics t on t.id = e.topic_id
       left join content.articles a on a.id = e.article_id
       left join content.contributors ac on ac.id = e.actor_contributor_id
      where e.contributor_id = $1::uuid
      order by e.created_at desc
      limit $2`,
    [contributorId, limit],
  )
  return result.rows
}

// Decayed event score: each event's points decay with the same 180-day
// half-life used by the aggregate reputation score, anchored per event.
export async function getReputationEventScore(db, contributorId) {
  const result = await db.query(
    `select coalesce(sum(
              e.points * power(0.5, extract(epoch from (now() - e.created_at)) / (180.0 * 86400))
            ), 0)::float8 as score,
            count(*)::int as events
       from content.contributor_reputation_events e
      where e.contributor_id = $1::uuid and e.invalidated_at is null`,
    [contributorId],
  )
  return result.rows[0] || { score: 0, events: 0 }
}

// Validated contribution outcomes per contributor: counts of reputation
// events that remain valid versus invalidated, plus the subset that
// represents reviewed, validated work (accepted corrections, verified
// contributions, accepted proposals, peer-reviewed improvements).
export async function outcomeStatsForContributors(db, contributorIds) {
  if (!contributorIds.length) return []
  const result = await db.query(
    `select contributor_id as "contributorId",
            count(*) filter (where invalidated_at is null)::int as "validEvents",
            count(*) filter (where invalidated_at is not null)::int as "invalidatedEvents",
            count(*) filter (
              where invalidated_at is null
                and event_type in ('accepted_correction', 'verified_contribution', 'accepted_proposal', 'peer_reviewed_improvement')
            )::int as "validatedOutcomes",
            coalesce(sum(points) filter (where invalidated_at is null), 0)::int as points
       from content.contributor_reputation_events
      where contributor_id = any($1::uuid[])
      group by contributor_id`,
    [contributorIds],
  )
  return result.rows
}

// Review outcomes per contributor, restricted to article_review reputation
// events: valid (non-invalidated) events are validated review outcomes and
// invalidated ones are overturned decisions. Used by the transparency index
// so reviewer reliability reflects what reviewers' verdicts actually did,
// not just their qualification or review volume.
export async function reviewOutcomeStatsForContributors(db, contributorIds) {
  if (!contributorIds.length) return []
  const result = await db.query(
    `select contributor_id as "contributorId",
            count(*) filter (where invalidated_at is null)::int as "validReviewEvents",
            count(*) filter (where invalidated_at is not null)::int as "overturnedEvents"
       from content.contributor_reputation_events
      where contributor_id = any($1::uuid[])
        and event_type = 'article_review'
      group by contributor_id`,
    [contributorIds],
  )
  return result.rows
}

export async function getReputationBreakdown(db, contributorId) {
  const [byType, byTopic, score] = await Promise.all([
    db.query(
      `select event_type as "eventType", count(*)::int as count,
              coalesce(sum(points), 0)::int as points
         from content.contributor_reputation_events
        where contributor_id = $1::uuid and invalidated_at is null
        group by event_type order by points desc`,
      [contributorId],
    ),
    db.query(
      `select t.slug as "topicSlug", t.name as "topic",
              count(*)::int as events, coalesce(sum(e.points), 0)::int as points
         from content.contributor_reputation_events e
         join content.topics t on t.id = e.topic_id
        where e.contributor_id = $1::uuid and e.invalidated_at is null
        group by t.id, t.slug, t.name
        order by points desc limit 10`,
      [contributorId],
    ),
    getReputationEventScore(db, contributorId),
  ])
  return {
    eventScore: Math.round((score.score || 0) * 100) / 100,
    eventCount: score.events || 0,
    byType: byType.rows,
    byTopic: byTopic.rows,
  }
}
