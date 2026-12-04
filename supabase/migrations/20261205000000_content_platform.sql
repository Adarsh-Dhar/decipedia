-- Decipedia content platform schema.
--
-- This schema owns public knowledge content served by the Node.js content
-- backend: articles, immutable revisions, topics, public contributor
-- profiles, activity events, notifications and the full-text search index.
--
-- The schema is intentionally NOT exposed through Supabase's public Data APIs:
-- anon and authenticated roles are revoked below. The backend connects with
-- its own server-side database credentials (DATABASE_URL) and is the only
-- intended reader/writer of these tables.

create schema if not exists content;

revoke all on schema content from public, anon, authenticated;
grant usage on schema content to postgres;
grant all privileges on all tables in schema content to postgres;
grant all privileges on all sequences in schema content to postgres;
alter default privileges in schema content grant all on tables to postgres;
alter default privileges in schema content grant all on sequences to postgres;

-- ---------------------------------------------------------------------------
-- Topics
-- ---------------------------------------------------------------------------

create table content.topics (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text not null default '',
  icon text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Contributors (public profiles only; auth.users is referenced, never exposed)
-- ---------------------------------------------------------------------------

create table content.contributors (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  username text not null unique,
  name text not null,
  bio text,
  avatar_url text,
  wallet_address text,
  website_url text,
  joined_at timestamptz not null default now(),
  is_public boolean not null default true
);

create unique index contributors_username_lower_idx
  on content.contributors (lower(username));

-- ---------------------------------------------------------------------------
-- Articles and immutable revisions
-- ---------------------------------------------------------------------------

create table content.articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  current_revision_id uuid,
  status text not null default 'published' check (status in ('published', 'hidden'))
);

create table content.article_revisions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references content.articles (id) on delete cascade,
  revision_number integer not null check (revision_number > 0),
  author_id uuid references content.contributors (id) on delete set null,
  title text not null,
  summary text not null default '',
  topic_id uuid references content.topics (id) on delete set null,
  tags text[] not null default '{}',
  content text not null default '',
  reference_urls text[] not null default '{}',
  revision_summary text not null default '',
  content_hash text,
  previous_content_hash text,
  transaction_hash text,
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'pending', 'verified', 'failed')),
  created_at timestamptz not null default now(),
  unique (article_id, revision_number),
  unique (article_id, id)
);

alter table content.articles
  add constraint articles_current_revision_fk
  foreign key (current_revision_id)
  references content.article_revisions (id)
  on delete set null;

create index articles_status_updated_idx
  on content.articles (status, updated_at desc);

create index article_revisions_article_number_idx
  on content.article_revisions (article_id, revision_number desc);

create index article_revisions_author_created_idx
  on content.article_revisions (author_id, created_at desc);

create index article_revisions_topic_created_idx
  on content.article_revisions (topic_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Activity events (derived from real publication/index events)
-- ---------------------------------------------------------------------------

create table content.activity_events (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('article-created', 'article-updated', 'revision-published')),
  actor_id uuid not null references content.contributors (id) on delete cascade,
  article_id uuid not null references content.articles (id) on delete cascade,
  revision_id uuid references content.article_revisions (id) on delete set null,
  summary text not null,
  transaction_hash text,
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'pending', 'verified', 'failed')),
  created_at timestamptz not null default now()
);

create index activity_created_idx
  on content.activity_events (created_at desc);

create index activity_actor_created_idx
  on content.activity_events (actor_id, created_at desc);

create index activity_article_created_idx
  on content.activity_events (article_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Notifications (recipient is always an auth.users id from a verified JWT)
-- ---------------------------------------------------------------------------

create table content.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  body text not null,
  target_url text,
  source_event_id uuid references content.activity_events (id) on delete set null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index notifications_recipient_created_idx
  on content.notifications (recipient_user_id, created_at desc);

create index notifications_unread_idx
  on content.notifications (recipient_user_id, created_at desc)
  where read_at is null;

-- ---------------------------------------------------------------------------
-- Full-text search index
-- ---------------------------------------------------------------------------

create table content.search_documents (
  id uuid primary key default gen_random_uuid(),
  resource_type text not null check (resource_type in ('article', 'topic', 'contributor')),
  resource_id uuid not null,
  title text not null default '',
  body text not null default '',
  updated_at timestamptz not null default now(),
  unique (resource_type, resource_id)
);

alter table content.search_documents
  add column search_vector tsvector
  generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(body, '')), 'B')
  ) stored;

create index search_documents_fts_idx
  on content.search_documents using gin (search_vector);
