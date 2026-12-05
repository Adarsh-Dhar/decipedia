-- Publication intents: private pending Gno transactions.
--
-- A publication intent freezes the exact article snapshot, canonical content
-- hash and contract-call arguments that the browser is allowed to sign. The
-- public articles/article_revisions tables are populated only after the
-- trusted indexer independently verifies the submitted transaction and realm
-- state.
--
-- Access model:
--   decipedia_backend   — create/read/update intents for the authenticated
--                         owner, and submit the wallet transaction hash.
--   decipedia_indexer   — read submitted intents and update only workflow
--                         columns while it verifies and indexes them.

create table if not exists content.publication_intents (
  id uuid primary key default gen_random_uuid(),

  owner_user_id uuid not null
    references auth.users (id) on delete cascade,

  contributor_id uuid not null
    references content.contributors (id) on delete cascade,

  kind text not null check (kind in ('article-create', 'article-revision')),

  slug text not null,

  snapshot jsonb not null,

  content_hash text not null,

  expected_wallet_address text not null,

  expected_revision_number integer check (expected_revision_number is null or expected_revision_number > 0),

  chain_id text not null,

  realm_path text not null,

  status text not null default 'awaiting-wallet'
    check (status in ('awaiting-wallet', 'submitted', 'indexing', 'confirmed', 'failed', 'expired')),

  transaction_hash text,

  article_id uuid references content.articles (id) on delete set null,

  revision_id uuid references content.article_revisions (id) on delete set null,

  idempotency_key text not null,

  expires_at timestamptz not null,

  failure_reason text,

  created_at timestamptz not null default now(),

  updated_at timestamptz not null default now(),

  unique (owner_user_id, idempotency_key)
);

create unique index if not exists publication_transaction_unique
  on content.publication_intents (chain_id, transaction_hash)
  where transaction_hash is not null;

create index if not exists publication_pending_idx
  on content.publication_intents (status, created_at)
  where status in ('submitted', 'indexing');

-- At most one in-flight intent may target a slug. This prevents two wallets
-- from preparing competing creates/revisions for the same article identity.
create unique index if not exists publication_active_slug_unique
  on content.publication_intents (slug)
  where status in ('awaiting-wallet', 'submitted', 'indexing');

create index if not exists publication_owner_created_idx
  on content.publication_intents (owner_user_id, created_at desc);

revoke all on content.publication_intents from public, anon, authenticated;

-- Keep privileges aligned with 20261208000000_backend_roles.sql. The grants
-- are repeated here so a database that already applied the role migration
-- still receives the new table's grants when this migration runs.
grant select, insert, update, delete on content.publication_intents to decipedia_backend;
grant select on content.publication_intents to decipedia_indexer;
grant update (status, transaction_hash, article_id, revision_id, failure_reason, updated_at)
  on content.publication_intents to decipedia_indexer;

-- The indexer is the only role allowed to publish verified content. It needs
-- to create the article/revision rows, point the article at the new revision,
-- and maintain the same search/activity/notification artifacts as the
-- backend indexing service.
grant insert on content.articles, content.article_revisions, content.topics to decipedia_indexer;
grant update (current_revision_id, updated_at) on content.articles to decipedia_indexer;
grant insert, update (title, body, updated_at) on content.search_documents to decipedia_indexer;
