-- Reference (source) health checks.
--
-- content.reference_checks stores mutable diagnostic results for the URLs in
-- article_revisions.reference_urls. It is deliberately separate from the
-- immutable revision snapshot: a check records whether a link was reachable
-- at check time, never that its contents are accurate. The unique
-- (revision_id, url) pair means each reference is checked once per revision
-- and re-checks update the same row.

create table content.reference_checks (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null,
  url text not null,
  status text not null default 'pending'
    check (status in ('pending', 'reachable', 'redirected', 'broken', 'blocked')),
  http_status integer,
  final_url text,
  checked_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (revision_id, url),
  foreign key (revision_id) references content.article_revisions (id) on delete cascade
);

create index reference_checks_revision_idx
  on content.reference_checks (revision_id);

create index reference_checks_pending_idx
  on content.reference_checks (status, checked_at)
  where status in ('pending', 'broken');

revoke all on content.reference_checks from public, anon, authenticated;

-- The public API reads check results; the reference checker worker (which may
-- run under a dedicated login role granted decipedia_reference_checker) needs
-- to find unchecked revisions and upsert results.
grant select on content.reference_checks to decipedia_backend;
grant select, insert, update on content.reference_checks to decipedia_backend;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'decipedia_reference_checker') then
    create role decipedia_reference_checker nologin;
  end if;
exception
  when insufficient_privilege then
    raise warning 'Could not create decipedia_reference_checker role; create it manually before granting.';
end;
$$;

grant usage on schema content to decipedia_reference_checker;
grant select on content.articles, content.article_revisions, content.reference_checks
  to decipedia_reference_checker;
grant insert, update on content.reference_checks to decipedia_reference_checker;
