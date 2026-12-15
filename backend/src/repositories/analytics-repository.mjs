// Article analytics: daily aggregate view counts. Views are deduplicated per
// (article, day, viewer hash) so refreshes do not inflate totals — each
// counter measures unique viewers per day, not total page loads — and no
// per-reader data is retained.

// The dedup insert and the counter increment run as one statement: if the
// dedup row already exists the whole statement is a no-op, and a failure
// can never leave a dedup record that suppresses a future increment.
export async function recordArticleView(db, { articleId, viewerHash }) {
  const result = await db.query(
    `with ins as (
       insert into content.article_view_visitors (article_id, day, viewer_hash)
       values ($1::uuid, current_date, $2)
       on conflict (article_id, day, viewer_hash) do nothing
       returning article_id
     )
     insert into content.article_view_daily (article_id, day, views)
     select $1::uuid, current_date, 1 from ins
     on conflict (article_id, day) do update set views = content.article_view_daily.views + 1
     returning article_id`,
    [articleId, viewerHash],
  )
  return result.rows.length > 0
}

export async function getArticleViewStats(db, articleId, { days = 30 } = {}) {
  const bounded = Math.min(Math.max(days, 1), 365)
  const result = await db.query(
    `select coalesce(sum(views), 0)::int as total,
            coalesce(sum(views) filter (where day >= current_date - ($2::int - 1)), 0)::int as recent,
            max(day) as "lastViewDay"
       from content.article_view_daily
      where article_id = $1::uuid`,
    [articleId, bounded],
  )
  return result.rows[0] || { total: 0, recent: 0, lastViewDay: null }
}

export async function listArticleViewSeries(db, articleId, { days = 30 } = {}) {
  const bounded = Math.min(Math.max(days, 1), 365)
  const result = await db.query(
    `select day::text, views
       from content.article_view_daily
      where article_id = $1::uuid and day >= current_date - ($2::int - 1)
      order by day asc`,
    [articleId, bounded],
  )
  return result.rows
}

// Engagement events are deduplicated per (article, day, event, viewer) via
// the visitors table, so each counter measures unique contributors per day
// rather than total actions; only aggregate daily counters are retained.
// The dedup insert and counter increment are a single atomic statement —
// same guarantee as recordArticleView.
export async function recordEngagementEvent(db, { articleId, event, viewerHash }) {
  const column = {
    save: 'saves',
    completion: 'completions',
    follow: 'follows',
    discussion: 'discussions',
    proposal: 'proposals',
    'accepted-correction': 'accepted_corrections',
    revision: 'revision_events',
  }[event]
  if (!column) return false
  const result = await db.query(
    `with ins as (
       insert into content.article_engagement_visitors (article_id, day, event, viewer_hash)
       values ($1::uuid, current_date, $2, $3)
       on conflict (article_id, day, event, viewer_hash) do nothing
       returning article_id
     )
     insert into content.article_engagement_daily (article_id, day, ${column})
     select $1::uuid, current_date, 1 from ins
     on conflict (article_id, day) do update set ${column} = content.article_engagement_daily.${column} + 1
     returning article_id`,
    [articleId, event, viewerHash],
  )
  return result.rows.length > 0
}

export async function getArticleEngagementStats(db, articleId, { days = 30 } = {}) {
  const bounded = Math.min(Math.max(days, 1), 365)
  const result = await db.query(
    `select coalesce(sum(saves), 0)::int as saves,
            coalesce(sum(completions), 0)::int as completions,
            coalesce(sum(follows), 0)::int as follows,
            coalesce(sum(discussions), 0)::int as discussions,
            coalesce(sum(proposals), 0)::int as proposals,
            coalesce(sum(accepted_corrections), 0)::int as "acceptedCorrections",
            coalesce(sum(revision_events), 0)::int as "revisionEvents"
       from content.article_engagement_daily
      where article_id = $1::uuid and day >= current_date - ($2::int - 1)`,
    [articleId, bounded],
  )
  return result.rows[0] || {}
}

export async function listArticleEngagementSeries(db, articleId, { days = 30 } = {}) {
  const bounded = Math.min(Math.max(days, 1), 365)
  const result = await db.query(
    `select day::text, saves, completions, follows, discussions, proposals,
            accepted_corrections as "acceptedCorrections", revision_events as "revisionEvents"
       from content.article_engagement_daily
      where article_id = $1::uuid and day >= current_date - ($2::int - 1)
      order by day asc`,
    [articleId, bounded],
  )
  return result.rows
}

export async function listPlatformViewStats(db, { days = 30, limit = 20 } = {}) {
  const bounded = Math.min(Math.max(days, 1), 365)
  const result = await db.query(
    `select a.slug as "articleSlug", r.title, sum(v.views)::int as views
       from content.article_view_daily v
       join content.articles a on a.id = v.article_id
       join content.article_revisions r on r.id = a.current_revision_id
      where v.day >= current_date - ($1::int - 1)
      group by a.slug, r.title
      order by views desc
      limit $2`,
    [bounded, limit],
  )
  return result.rows
}
