-- Claim audit integrity: soft deletion for claims, immutable status events,
-- actor attribution snapshots, and protection against hard deletes that
-- would erase recorded decisions.

-- Soft-delete columns on claims. Public queries exclude deleted rows; the
-- rows (and their event history) are retained for audit.
alter table content.article_claims
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by_id uuid references content.contributors (id) on delete set null;
create index if not exists article_claims_live_idx
  on content.article_claims (article_id, status) where deleted_at is null;

-- Actor attribution survives contributor removal: snapshot the username and
-- display name at decision time.
alter table content.claim_status_events
  add column if not exists actor_username text,
  add column if not exists actor_name text;

-- Status events are immutable: block updates and deletes for every role.
create or replace function content.prevent_claim_event_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'claim_status_events is append-only';
end;
$$;

drop trigger if exists claim_status_events_no_update on content.claim_status_events;
create trigger claim_status_events_no_update
  before update or delete on content.claim_status_events
  for each row execute function content.prevent_claim_event_mutation();

-- A claim that has recorded decisions can never be hard-deleted (e.g. via
-- article/revision cascade). Soft deletion is the only removal path.
create or replace function content.prevent_claim_hard_delete()
returns trigger
language plpgsql
as $$
begin
  if exists (select 1 from content.claim_status_events e where e.claim_id = old.id) then
    raise exception 'claims with recorded status events cannot be hard-deleted';
  end if;
  return old;
end;
$$;

drop trigger if exists article_claims_no_hard_delete on content.article_claims;
create trigger article_claims_no_hard_delete
  before delete on content.article_claims
  for each row execute function content.prevent_claim_hard_delete();

-- Audit views need the new columns; the backend already has table grants.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'decipedia_backend') then
    grant select, insert, update on content.article_claims to decipedia_backend;
    grant select, insert on content.claim_status_events to decipedia_backend;
    grant update (deleted_at, deleted_by_id) on content.article_claims to decipedia_backend;
  end if;
end $$;
