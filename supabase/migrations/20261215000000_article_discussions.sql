-- Article discussions (comments) and reports.
--
-- Discussions are off-chain community conversation attached to an article and,
-- optionally, the exact revision being discussed. Deletion is a soft status
-- transition so moderation history is preserved; reports are append-only.

create table content.article_discussions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references content.articles (id) on delete cascade,
  revision_id uuid,
  parent_id uuid references content.article_discussions (id) on delete cascade,
  author_contributor_id uuid references content.contributors (id) on delete set null,
  author_address text not null,
  body text not null,
  status text not null default 'visible' check (status in ('visible', 'deleted', 'hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (article_id, revision_id)
    references content.article_revisions (article_id, id)
    on delete set null (revision_id)
);

create index article_discussions_article_idx
  on content.article_discussions (article_id, created_at);

create index article_discussions_parent_idx
  on content.article_discussions (parent_id)
  where parent_id is not null;

create index article_discussions_author_idx
  on content.article_discussions (author_contributor_id, created_at desc);

create table content.discussion_reports (
  id uuid primary key default gen_random_uuid(),
  discussion_id uuid not null references content.article_discussions (id) on delete cascade,
  reporter_contributor_id uuid references content.contributors (id) on delete set null,
  reporter_address text not null,
  reason text not null,
  details text not null default '',
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now()
);

create index discussion_reports_discussion_idx
  on content.discussion_reports (discussion_id, created_at desc);

create index discussion_reports_status_idx
  on content.discussion_reports (status, created_at desc);

revoke all on content.article_discussions, content.discussion_reports
  from public, anon, authenticated;

-- Authors may soft-delete their own comments (status update); reports are
-- append-only so the backend role cannot edit or remove them.
grant select, insert, update on content.article_discussions to decipedia_backend;
grant select, insert on content.discussion_reports to decipedia_backend;
grant select, insert, update on content.article_discussions to postgres;
grant select, insert on content.discussion_reports to postgres;
