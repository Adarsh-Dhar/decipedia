-- Remaining roadmap features, one migration:
--   #4  disputes & retractions        #5  edit proposals, reviews, attribution
--   #15 article forks                 #8  subject communities
--   #10 semantic search (pgvector)    #11 learning paths
--   #14 editorial governance          #16 API keys
-- (#13 attribution certificates are derived from chain + attribution data and
--  need no table.)
--
-- Conventions follow earlier migrations: nothing is exposed to anon /
-- authenticated; decipedia_backend gets the minimum it needs; only the
-- trusted indexer writes revision_attributions / article_forks and moves a
-- proposal to 'merged'. content.article_revisions stays immutable, so
-- per-revision data lives in side tables.

-- pgvector: on Supabase the extension lives in the `extensions` schema, which
-- is on the default search_path, so the unqualified `vector` type resolves.
create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- #5 Edit proposals (also the carrier for #15 fork merges and #4 corrections)
-- ---------------------------------------------------------------------------

create table if not exists content.edit_proposals (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references content.articles (id) on delete cascade,
  base_revision_id uuid not null references content.article_revisions (id),
  proposer_id uuid not null references content.contributors (id),
  origin text not null default 'human' check (origin in ('human', 'ai')),

  -- Set when the proposal merges a fork back into its source article.
  source_article_id uuid references content.articles (id),
  source_revision_id uuid references content.article_revisions (id),

  title text not null check (char_length(title) between 1 and 200),
  summary text not null default '' check (char_length(summary) <= 1000),
  topic text not null check (char_length(topic) between 1 and 500),
  tags text[] not null default '{}',
  content text not null check (char_length(content) between 1 and 200000),
  reference_urls text[] not null default '{}',
  rationale text not null default '' check (char_length(rationale) <= 2000),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),

  status text not null default 'open'
    check (status in ('open', 'approved', 'rejected', 'merged', 'withdrawn', 'stale')),
  review_hash text check (review_hash is null or review_hash ~ '^[0-9a-f]{64}$'),
  merged_revision_id uuid references content.article_revisions (id),
  merged_by_id uuid references content.contributors (id),
  merged_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((source_article_id is null) = (source_revision_id is null))
);

create index if not exists edit_proposals_article_status_idx
  on content.edit_proposals (article_id, status, created_at desc, id desc);
create index if not exists edit_proposals_proposer_idx
  on content.edit_proposals (proposer_id, created_at desc, id desc);
create unique index if not exists edit_proposals_live_duplicate_uq
  on content.edit_proposals (article_id, proposer_id, content_hash)
  where status in ('open', 'approved');

-- Verdict vocabulary matches content.article_reviews (approved /
-- changes_requested / rejected).
create table if not exists content.proposal_reviews (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references content.edit_proposals (id) on delete cascade,
  reviewer_id uuid not null references content.contributors (id),
  verdict text not null check (verdict in ('approved', 'changes_requested', 'rejected')),
  body text not null default '' check (char_length(body) <= 4000),
  accuracy_ok boolean,
  sources_ok boolean,
  quality_ok boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (proposal_id, reviewer_id)
);
create index if not exists proposal_reviews_proposal_idx
  on content.proposal_reviews (proposal_id, created_at, id);

-- Written only by the indexer after it verified the merge transaction.
create table if not exists content.revision_attributions (
  revision_id uuid primary key references content.article_revisions (id),
  proposal_id uuid references content.edit_proposals (id),
  proposer_id uuid references content.contributors (id),
  merged_by_id uuid references content.contributors (id),
  review_hash text check (review_hash is null or review_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists revision_attributions_proposer_idx
  on content.revision_attributions (proposer_id);

-- ---------------------------------------------------------------------------
-- #15 Forks: a fork is an ordinary article owned by the forker plus this link
-- ---------------------------------------------------------------------------

create table if not exists content.article_forks (
  fork_article_id uuid primary key references content.articles (id) on delete cascade,
  source_article_id uuid not null references content.articles (id),
  source_revision_id uuid not null references content.article_revisions (id),
  forked_by_id uuid not null references content.contributors (id),
  created_at timestamptz not null default now(),
  check (fork_article_id <> source_article_id)
);
create index if not exists article_forks_source_idx
  on content.article_forks (source_article_id, created_at desc);

-- ---------------------------------------------------------------------------
-- #4 Disputes and retractions
-- ---------------------------------------------------------------------------

create table if not exists content.claim_disputes (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references content.articles (id) on delete cascade,
  revision_id uuid not null references content.article_revisions (id),
  reporter_id uuid not null references content.contributors (id),
  claim_text text not null check (char_length(claim_text) between 1 and 1000),
  reason text not null check (char_length(reason) between 1 and 2000),
  evidence_urls text[] not null default '{}',
  status text not null default 'open'
    check (status in ('open', 'accepted', 'rejected', 'withdrawn')),
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 2000),
  resolved_by_id uuid references content.contributors (id),
  resolved_at timestamptz,
  correction_proposal_id uuid references content.edit_proposals (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status = 'withdrawn' or ((status = 'open') = (resolved_at is null)))
);
create index if not exists claim_disputes_article_idx
  on content.claim_disputes (article_id, status, created_at desc, id desc);
create index if not exists claim_disputes_reporter_idx
  on content.claim_disputes (reporter_id, created_at desc);

-- A retraction never removes content: every revision stays readable and
-- verifiable. It only marks the article (or one revision) as retracted.
create table if not exists content.article_retractions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references content.articles (id) on delete cascade,
  revision_id uuid references content.article_revisions (id),
  retracted_by_id uuid not null references content.contributors (id),
  reason text not null check (char_length(reason) between 1 and 2000),
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create index if not exists article_retractions_article_idx
  on content.article_retractions (article_id, created_at desc);
create unique index if not exists article_retractions_active_uq
  on content.article_retractions (article_id, coalesce(revision_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where withdrawn_at is null;

-- ---------------------------------------------------------------------------
-- #8 Subject communities
-- ---------------------------------------------------------------------------

create table if not exists content.communities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  description text not null default '' check (char_length(description) <= 1000),
  topic_id uuid references content.topics (id),
  created_by_id uuid not null references content.contributors (id),
  created_at timestamptz not null default now()
);

create table if not exists content.community_members (
  community_id uuid not null references content.communities (id) on delete cascade,
  contributor_id uuid not null references content.contributors (id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'steward')),
  joined_at timestamptz not null default now(),
  primary key (community_id, contributor_id)
);
create index if not exists community_members_contributor_idx
  on content.community_members (contributor_id);

-- Topic collections: the articles a community curates and reviews.
create table if not exists content.community_articles (
  community_id uuid not null references content.communities (id) on delete cascade,
  article_id uuid not null references content.articles (id) on delete cascade,
  added_by_id uuid not null references content.contributors (id),
  added_at timestamptz not null default now(),
  primary key (community_id, article_id)
);
create index if not exists community_articles_article_idx
  on content.community_articles (article_id);

-- ---------------------------------------------------------------------------
-- #10 Semantic search
-- ---------------------------------------------------------------------------

-- One embedding per revision; the worker embeds each new current revision.
-- 1024 dimensions suits most hosted embedding models; changing providers with
-- a different size requires a new column or table plus a re-embed.
create table if not exists content.article_embeddings (
  revision_id uuid primary key references content.article_revisions (id),
  article_id uuid not null references content.articles (id) on delete cascade,
  model text not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  embedding vector(1024) not null,
  created_at timestamptz not null default now()
);
create index if not exists article_embeddings_article_idx
  on content.article_embeddings (article_id);
create index if not exists article_embeddings_hnsw_idx
  on content.article_embeddings using hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- #11 Learning paths
-- ---------------------------------------------------------------------------

create table if not exists content.learning_paths (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 120),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  description text not null default '' check (char_length(description) <= 1000),
  author_id uuid not null references content.contributors (id),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists learning_paths_status_idx
  on content.learning_paths (status, published_at desc);

create table if not exists content.learning_path_items (
  path_id uuid not null references content.learning_paths (id) on delete cascade,
  position integer not null check (position >= 1),
  article_id uuid not null references content.articles (id) on delete cascade,
  note text not null default '' check (char_length(note) <= 500),
  primary key (path_id, position),
  unique (path_id, article_id)
);

create table if not exists content.account_path_progress (
  owner_address text not null,
  path_id uuid not null references content.learning_paths (id) on delete cascade,
  article_id uuid not null references content.articles (id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (owner_address, path_id, article_id)
);

-- ---------------------------------------------------------------------------
-- #14 Editorial governance (off-chain, separate from article ownership)
-- ---------------------------------------------------------------------------

create table if not exists content.governance_proposals (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  body text not null check (char_length(body) between 1 and 10000),
  category text not null default 'policy' check (category in ('policy', 'editorial-rule', 'other')),
  author_id uuid not null references content.contributors (id),
  status text not null default 'open' check (status in ('open', 'passed', 'failed', 'withdrawn')),
  opens_at timestamptz not null default now(),
  closes_at timestamptz not null,
  quorum integer not null default 5 check (quorum >= 1),
  pass_threshold numeric(4, 3) not null default 0.667 check (pass_threshold > 0.5 and pass_threshold <= 1),
  tally jsonb,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (closes_at > opens_at)
);
create index if not exists governance_proposals_status_idx
  on content.governance_proposals (status, closes_at);

-- Votes are final: no update or delete grant exists for any role.
create table if not exists content.governance_votes (
  proposal_id uuid not null references content.governance_proposals (id) on delete cascade,
  voter_id uuid not null references content.contributors (id),
  choice text not null check (choice in ('for', 'against', 'abstain')),
  created_at timestamptz not null default now(),
  primary key (proposal_id, voter_id)
);

-- ---------------------------------------------------------------------------
-- #16 API keys (only a SHA-256 of the key is stored)
-- ---------------------------------------------------------------------------

create table if not exists content.api_keys (
  id uuid primary key default gen_random_uuid(),
  owner_address text not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  key_prefix text not null check (char_length(key_prefix) between 6 and 16),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null default '{read}',
  rate_limit_per_minute integer not null default 120 check (rate_limit_per_minute between 1 and 6000),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists api_keys_owner_idx on content.api_keys (owner_address, created_at desc);

-- ---------------------------------------------------------------------------
-- Access control
-- ---------------------------------------------------------------------------

revoke all on
  content.edit_proposals, content.proposal_reviews, content.revision_attributions,
  content.article_forks, content.claim_disputes, content.article_retractions,
  content.communities, content.community_members, content.community_articles,
  content.article_embeddings, content.learning_paths, content.learning_path_items,
  content.account_path_progress, content.governance_proposals, content.governance_votes,
  content.api_keys
  from public, anon, authenticated;

grant select, insert, update on
  content.edit_proposals, content.proposal_reviews, content.claim_disputes,
  content.article_retractions, content.communities, content.learning_paths,
  content.governance_proposals, content.api_keys, content.article_embeddings
  to decipedia_backend;
grant select, insert, update, delete on
  content.community_members, content.community_articles,
  content.learning_path_items, content.account_path_progress
  to decipedia_backend;
grant select, insert on content.governance_votes to decipedia_backend;
grant select on content.revision_attributions, content.article_forks to decipedia_backend;

-- The indexer verifies merges and fork creation on chain, then records them.
grant select on content.edit_proposals, content.proposal_reviews to decipedia_indexer;
grant update (status, merged_revision_id, merged_by_id, merged_at, updated_at)
  on content.edit_proposals to decipedia_indexer;
grant select, insert on content.revision_attributions, content.article_forks to decipedia_indexer;
