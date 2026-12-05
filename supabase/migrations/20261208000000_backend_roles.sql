-- Database role separation for production.
--
-- Two NOLOGIN group roles model the trust boundary described in
-- 20261206000000_content_hardening.sql:
--
--   decipedia_backend   — the public content API. Full DML on content data,
--                         EXCEPT it cannot UPDATE content.article_revisions
--                         at all: verification_status / transaction_hash are
--                         writable only by the indexer role, so ordinary API
--                         operations can never declare a revision verified.
--   decipedia_indexer   — the trusted chain indexer. May read content data
--                         and UPDATE only the two verification columns on
--                         article_revisions, plus insert the activity events
--                         and notifications produced by confirmations.
--
-- Neither role owns the tables, so neither can ALTER/DROP tables nor disable
-- the article_revisions_immutable trigger — only a superuser/owner can.
--
-- Deployment: create login roles and grant these groups, e.g.
--   create role decipedia_api_login login password '...';
--   grant decipedia_backend to decipedia_api_login;
--   create role decipedia_indexer_login login password '...';
--   grant decipedia_indexer to decipedia_indexer_login;
-- then point DATABASE_URL at the login role, and the indexer at its own.
--
-- If the migration role lacks CREATEROLE the DO block emits a warning and
-- skips role creation; create the roles manually in that case — the GRANTs
-- below still fail loudly if the roles are missing.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'decipedia_backend') then
    create role decipedia_backend nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'decipedia_indexer') then
    create role decipedia_indexer nologin;
  end if;
exception
  when insufficient_privilege then
    raise warning 'Could not create decipedia_backend/decipedia_indexer roles; create them manually before granting.';
end;
$$;

grant usage on schema content to decipedia_backend, decipedia_indexer;

-- Backend API role: reads and writes all content data. article_revisions is
-- insert/select only — revisions are immutable snapshots and only the
-- indexer may touch their verification columns.
grant select, insert, update, delete
  on content.topics, content.contributors, content.articles,
     content.activity_events, content.notifications, content.search_documents
  to decipedia_backend;
grant select, insert on content.article_revisions to decipedia_backend;

-- Indexer role: read access to verify against stored content, column-level
-- write access to the two mutable verification fields, and insert access for
-- the confirmation artifacts (activity event + notification).
grant select on content.topics, content.articles, content.contributors to decipedia_indexer;
grant select, update (verification_status, transaction_hash)
  on content.article_revisions to decipedia_indexer;
grant insert on content.activity_events, content.notifications to decipedia_indexer;
