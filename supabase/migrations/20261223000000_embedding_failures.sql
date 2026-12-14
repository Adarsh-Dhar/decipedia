-- Embedding worker failure tracking (#10 of the v13 completion plan).
--
-- content.article_embeddings only has a row after a successful embed, so
-- transient provider failures need their own ledger: the worker upserts one
-- row per (revision, model) with the attempt count and last error, and clears
-- it when the embedding lands.

create table if not exists content.embedding_failures (
  revision_id uuid not null references content.article_revisions (id) on delete cascade,
  article_id uuid not null references content.articles (id) on delete cascade,
  model text not null,
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  last_attempt_at timestamptz not null default now(),
  primary key (revision_id, model)
);
create index if not exists embedding_failures_article_idx
  on content.embedding_failures (article_id);

revoke all on content.embedding_failures from public, anon, authenticated;

grant select, insert, update, delete on content.embedding_failures to decipedia_backend;
grant select on content.embedding_failures to decipedia_indexer;

-- ---------------------------------------------------------------------------
-- Least-privilege role for the embedding worker. It reads published articles
-- and their current revisions and writes embeddings + the failure ledger —
-- it cannot modify article revisions, verification records, or any other
-- content table. Create the login once per environment:
--   create role decipedia_embedding_worker_login login password '<secret>';
--   grant decipedia_embedding_worker to decipedia_embedding_worker_login;
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'decipedia_embedding_worker') then
    create role decipedia_embedding_worker nologin;
  end if;
end $$;

grant usage on schema content to decipedia_embedding_worker;
grant select on content.articles, content.article_revisions to decipedia_embedding_worker;
grant select, insert, update, delete on
  content.article_embeddings, content.embedding_failures
  to decipedia_embedding_worker;
