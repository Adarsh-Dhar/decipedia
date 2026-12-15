-- Aggregate article engagement metrics. Daily counters only — individual
-- reader actions are deduplicated through viewer hashes and never stored
-- in identifiable form.

create table if not exists content.article_engagement_daily (
  article_id uuid not null references content.articles (id) on delete cascade,
  day date not null,
  saves integer not null default 0,
  completions integer not null default 0,
  follows integer not null default 0,
  discussions integer not null default 0,
  proposals integer not null default 0,
  accepted_corrections integer not null default 0,
  revision_events integer not null default 0,
  primary key (article_id, day)
);

-- One row per (article, day, event, viewer hash): the existence of the row
-- is what deduplicates repeat events; it stores no further reader data.
create table if not exists content.article_engagement_visitors (
  article_id uuid not null references content.articles (id) on delete cascade,
  day date not null,
  event text not null,
  viewer_hash text not null,
  primary key (article_id, day, event, viewer_hash)
);
create index if not exists article_engagement_visitors_day_idx
  on content.article_engagement_visitors (day);

revoke all on content.article_engagement_daily from public, anon, authenticated;
revoke all on content.article_engagement_visitors from public, anon, authenticated;
grant select, insert, update on content.article_engagement_daily to decipedia_backend;
grant select, insert, update, delete on content.article_engagement_visitors to decipedia_backend;
grant select on content.article_engagement_daily to decipedia_indexer;
grant select on content.article_engagement_visitors to decipedia_indexer;
