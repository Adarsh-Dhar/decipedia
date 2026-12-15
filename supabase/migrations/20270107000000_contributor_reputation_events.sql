-- Quality-based contributor reputation. Events credit meaningful reviewed
-- work; the score is computed from validated, non-invalidated events with
-- per-event time decay — not raw edit counts.

create table if not exists content.contributor_reputation_events (
  id uuid primary key default gen_random_uuid(),
  contributor_id uuid not null references content.contributors (id) on delete cascade,
  topic_id uuid references content.topics (id) on delete set null,
  article_id uuid references content.articles (id) on delete set null,
  event_type text not null check (event_type in (
    'accepted_correction',
    'source_assessment',
    'article_review',
    'verified_contribution',
    'discussion_participation',
    'accepted_proposal',
    'peer_reviewed_improvement'
  )),
  points integer not null check (points > 0 and points <= 50),
  actor_contributor_id uuid references content.contributors (id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  invalidated_at timestamptz
);
create index if not exists contributor_reputation_events_contributor_idx
  on content.contributor_reputation_events (contributor_id, created_at desc)
  where invalidated_at is null;
create index if not exists contributor_reputation_events_topic_idx
  on content.contributor_reputation_events (contributor_id, topic_id)
  where invalidated_at is null;

revoke all on content.contributor_reputation_events from public, anon, authenticated;
grant select, insert, update on content.contributor_reputation_events to decipedia_backend;
grant select on content.contributor_reputation_events to decipedia_indexer;
