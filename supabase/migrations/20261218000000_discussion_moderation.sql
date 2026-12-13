-- Discussion moderation workflow.
--
-- content.moderators lists wallet addresses allowed to moderate discussions.
-- Membership is managed out-of-band (SQL/admin); the backend only reads it.
-- discussion_reports gains resolution audit columns, and
-- discussion_moderation_actions is an append-only log of hide/restore
-- decisions so moderator identity and history are preserved.

create table content.moderators (
  owner_address text primary key,
  created_at timestamptz not null default now()
);

alter table content.discussion_reports
  add column if not exists resolved_by_address text,
  add column if not exists resolved_at timestamptz,
  add column if not exists resolution_note text;

create table content.discussion_moderation_actions (
  id uuid primary key default gen_random_uuid(),
  discussion_id uuid not null references content.article_discussions (id) on delete cascade,
  report_id uuid references content.discussion_reports (id) on delete set null,
  action text not null check (action in ('hidden', 'restored')),
  actor_address text not null,
  created_at timestamptz not null default now()
);

create index discussion_moderation_actions_discussion_idx
  on content.discussion_moderation_actions (discussion_id, created_at desc);

revoke all on content.moderators, content.discussion_moderation_actions
  from public, anon, authenticated;

-- The backend reads moderator membership and appends moderation actions.
-- Report status transitions (open -> resolved/dismissed) need UPDATE, which
-- the earlier append-only grant intentionally withheld.
grant select on content.moderators to decipedia_backend;
grant select, insert, update on content.discussion_reports to decipedia_backend;
grant select, insert on content.discussion_moderation_actions to decipedia_backend;

grant select, insert on content.moderators to postgres;
grant select, insert, update on content.discussion_reports to postgres;
grant select, insert on content.discussion_moderation_actions to postgres;

-- recordChainConfirmation now checks the recipient's article-update
-- notification preference before writing the "Article verified" notice;
-- the indexer role therefore needs read access to account_preferences.
grant select on content.account_preferences to decipedia_indexer;
