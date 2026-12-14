-- Product expansion phase: claim-to-source mapping, reviewer qualifications,
-- knowledge entities, watchlists, privacy-preserving analytics, translations,
-- permanent archive records, and weekly digest bookkeeping.

-- ---------------------------------------------------------------------------
-- Article claims: explicit claim -> source mappings on a published revision.
-- reference_index points into the revision's reference_urls array (0-based);
-- evidence_urls holds additional supporting links.
-- ---------------------------------------------------------------------------

create table if not exists content.article_claims (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references content.articles (id) on delete cascade,
  revision_id uuid not null references content.article_revisions (id) on delete cascade,
  claim_text text not null check (char_length(claim_text) between 1 and 2000),
  reference_index integer check (reference_index is null or reference_index >= 0),
  evidence_urls text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'disputed', 'verified', 'retracted')),
  created_by_id uuid references content.contributors (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists article_claims_article_idx
  on content.article_claims (article_id, status, created_at);
create index if not exists article_claims_revision_idx
  on content.article_claims (revision_id);

-- ---------------------------------------------------------------------------
-- Reviewer qualifications: topic-scoped reviewer credentials. Self-service
-- requests start 'pending'; an existing qualified reviewer or steward approves.
-- ---------------------------------------------------------------------------

create table if not exists content.reviewer_qualifications (
  contributor_id uuid not null references content.contributors (id) on delete cascade,
  topic_id uuid not null references content.topics (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'revoked')),
  note text check (note is null or char_length(note) <= 500),
  decided_by_id uuid references content.contributors (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (contributor_id, topic_id)
);
create index if not exists reviewer_qualifications_topic_idx
  on content.reviewer_qualifications (topic_id, status);

-- ---------------------------------------------------------------------------
-- Knowledge graph entities: concepts, people, organizations and events that
-- articles mention, distinct from article-to-article relations.
-- ---------------------------------------------------------------------------

create table if not exists content.entities (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('concept', 'person', 'organization', 'event')),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 120),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 5000),
  created_by_id uuid references content.contributors (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists entities_type_idx on content.entities (type, name);

create table if not exists content.entity_relations (
  id uuid primary key default gen_random_uuid(),
  source_entity_id uuid not null references content.entities (id) on delete cascade,
  target_entity_id uuid not null references content.entities (id) on delete cascade,
  relation_type text not null check (relation_type in (
    'related', 'part_of', 'caused_by', 'preceded_by', 'followed_by',
    'member_of', 'works_at', 'occurred_at', 'about'
  )),
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'rejected')),
  created_by_id uuid references content.contributors (id) on delete set null,
  decided_by_id uuid references content.contributors (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  check (source_entity_id <> target_entity_id)
);
create index if not exists entity_relations_source_idx
  on content.entity_relations (source_entity_id, status);
create index if not exists entity_relations_target_idx
  on content.entity_relations (target_entity_id, status);

create table if not exists content.article_entities (
  article_id uuid not null references content.articles (id) on delete cascade,
  entity_id uuid not null references content.entities (id) on delete cascade,
  role text not null default 'mentions' check (role in ('subject', 'mentions', 'related')),
  created_by_id uuid references content.contributors (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (article_id, entity_id)
);
create index if not exists article_entities_entity_idx
  on content.article_entities (entity_id);

-- ---------------------------------------------------------------------------
-- Watchlists: article and contributor follows alongside the existing topic
-- follows. Same owner_address identity model as account_topic_follows.
-- ---------------------------------------------------------------------------

create table if not exists content.account_article_follows (
  owner_address text not null,
  article_id uuid not null references content.articles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_address, article_id)
);
create index if not exists account_article_follows_article_idx
  on content.account_article_follows (article_id);

create table if not exists content.account_contributor_follows (
  owner_address text not null,
  contributor_id uuid not null references content.contributors (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_address, contributor_id)
);
create index if not exists account_contributor_follows_contributor_idx
  on content.account_contributor_follows (contributor_id);

-- ---------------------------------------------------------------------------
-- Article analytics: daily view aggregates only. No per-reader rows are kept;
-- a view is counted once per article per viewer-token hash per day.
-- ---------------------------------------------------------------------------

create table if not exists content.article_view_daily (
  article_id uuid not null references content.articles (id) on delete cascade,
  day date not null,
  views integer not null default 0 check (views >= 0),
  primary key (article_id, day)
);
create index if not exists article_view_daily_day_idx
  on content.article_view_daily (day desc);

create table if not exists content.article_view_visitors (
  article_id uuid not null references content.articles (id) on delete cascade,
  day date not null,
  viewer_hash text not null,
  primary key (article_id, day, viewer_hash)
);

-- ---------------------------------------------------------------------------
-- Translations: articles carry an ISO-ish language tag; translation links are
-- symmetric pairs curated by contributors.
-- ---------------------------------------------------------------------------

alter table content.articles
  add column if not exists language text not null default 'en'
    check (char_length(language) between 2 and 12);

create table if not exists content.article_translations (
  article_id uuid not null references content.articles (id) on delete cascade,
  translation_article_id uuid not null references content.articles (id) on delete cascade,
  language text not null check (char_length(language) between 2 and 12),
  created_by_id uuid references content.contributors (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (article_id, translation_article_id),
  check (article_id <> translation_article_id)
);
create index if not exists article_translations_target_idx
  on content.article_translations (translation_article_id);

-- ---------------------------------------------------------------------------
-- Permanent knowledge archive: one record per archived revision pointing at
-- the stored snapshot location plus replication metadata.
-- ---------------------------------------------------------------------------

create table if not exists content.archive_records (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null unique references content.article_revisions (id) on delete cascade,
  archive_uri text not null,
  content_hash text not null,
  bytes integer,
  status text not null default 'archived' check (status in ('pending', 'archived', 'failed')),
  replicas jsonb not null default '[]',
  archived_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists archive_records_status_idx
  on content.archive_records (status, archived_at desc);

-- ---------------------------------------------------------------------------
-- Weekly digest: at most one digest per owner address per ISO week.
-- ---------------------------------------------------------------------------

create table if not exists content.account_digest_sends (
  owner_address text not null,
  week date not null,
  sent_at timestamptz not null default now(),
  item_count integer not null default 0,
  primary key (owner_address, week)
);

-- Weekly digest opt-out alongside the other notification preferences.
alter table content.account_preferences
  add column if not exists notify_digest boolean not null default true;

revoke all on content.article_claims, content.reviewer_qualifications,
  content.entities, content.entity_relations, content.article_entities,
  content.account_article_follows, content.account_contributor_follows,
  content.article_view_daily, content.article_view_visitors,
  content.article_translations, content.archive_records, content.account_digest_sends
  from public, anon, authenticated;

grant select, insert, update, delete
  on content.article_claims, content.reviewer_qualifications,
     content.entities, content.entity_relations, content.article_entities,
     content.account_article_follows, content.account_contributor_follows,
     content.article_view_daily, content.article_view_visitors,
     content.article_translations, content.archive_records, content.account_digest_sends
  to decipedia_backend;
grant select
  on content.article_claims, content.entities, content.entity_relations,
     content.article_entities, content.article_translations, content.archive_records
  to decipedia_indexer;
