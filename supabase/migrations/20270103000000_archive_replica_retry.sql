-- Archive durability: retry scheduling, replica health and atomic job
-- claiming so failed snapshots are retried instead of stuck forever.

alter table content.archive_records
  add column if not exists retry_count integer not null default 0,
  add column if not exists last_attempt_at timestamptz,
  add column if not exists next_retry_at timestamptz,
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_owner text;

-- 'processing' marks a record currently claimed by a worker.
alter table content.archive_records
  drop constraint if exists archive_records_status_check;
alter table content.archive_records
  add constraint archive_records_status_check
  check (status in ('pending', 'processing', 'archived', 'failed'));

create index if not exists archive_records_retry_idx
  on content.archive_records (status, next_retry_at)
  where status in ('pending', 'failed');

-- Replica health lives in the existing replicas jsonb column; no schema
-- change needed beyond the retry/claim columns above.

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'decipedia_backend') then
    grant select, insert, update on content.archive_records to decipedia_backend;
  end if;
  if exists (select 1 from pg_roles where rolname = 'decipedia_indexer') then
    grant select, insert, update on content.archive_records to decipedia_indexer;
  end if;
end $$;
