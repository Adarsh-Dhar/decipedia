-- Account-level reading progress, decoupled from bookmarks.
--
-- Reading progress must sync for any article the reader opened — including
-- articles saved only for offline reading that were never bookmarked. The
-- bookmark row stays the "saved" signal; this table is the per-article
-- reading state upserted by the offline sync endpoint.

create table if not exists content.account_reading_progress (
  owner_address text not null,
  article_slug text not null,
  progress integer not null check (progress >= 0 and progress <= 100),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_address, article_slug)
);

alter table content.account_reading_progress
  drop constraint if exists account_reading_progress_article_slug_fkey;
alter table content.account_reading_progress
  add constraint account_reading_progress_article_slug_fkey
  foreign key (article_slug) references content.articles (slug) on delete cascade;

create index if not exists account_reading_progress_owner_updated_idx
  on content.account_reading_progress (owner_address, updated_at desc);

revoke all on content.account_reading_progress
  from public, anon, authenticated;

grant select, insert, update, delete
  on content.account_reading_progress
  to decipedia_backend;
