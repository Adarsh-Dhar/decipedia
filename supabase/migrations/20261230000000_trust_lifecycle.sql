-- Trust lifecycle phase: immutable claim-status history, dispute->claim
-- linkage, reviewer-qualification rejection, and translation provenance.

-- ---------------------------------------------------------------------------
-- Claim status events: append-only audit trail for every claim status change
-- (verify / dispute / retract / reopen). Rows are never updated or deleted.
-- ---------------------------------------------------------------------------

create table if not exists content.claim_status_events (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references content.article_claims (id) on delete cascade,
  from_status text not null,
  to_status text not null check (to_status in ('active', 'disputed', 'verified', 'retracted')),
  reason text check (reason is null or char_length(reason) <= 2000),
  evidence_urls text[] not null default '{}',
  actor_id uuid references content.contributors (id) on delete set null,
  source text not null default 'reviewer' check (source in ('reviewer', 'dispute', 'system')),
  created_at timestamptz not null default now()
);
create index if not exists claim_status_events_claim_idx
  on content.claim_status_events (claim_id, created_at);

-- Link claim disputes back to the structured claim they contest, when the
-- reporter (or a syncing reviewer decision) identified one.
alter table content.claim_disputes
  add column if not exists claim_id uuid references content.article_claims (id) on delete set null;
create index if not exists claim_disputes_claim_idx
  on content.claim_disputes (claim_id) where claim_id is not null;

-- Reviewer qualifications gain a terminal 'rejected' state alongside the
-- existing pending/approved/revoked lifecycle.
alter table content.reviewer_qualifications
  drop constraint if exists reviewer_qualifications_status_check;
alter table content.reviewer_qualifications
  add constraint reviewer_qualifications_status_check
  check (status in ('pending', 'approved', 'rejected', 'revoked'));

-- Translation provenance: the exact source revision a translation link was
-- based on, so outdated-translation detection can compare against later
-- source revisions instead of relying only on timestamps.
alter table content.article_translations
  add column if not exists based_on_revision_id uuid references content.article_revisions (id) on delete set null;

-- Archive records gain an explicit integrity flag set when a snapshot was
-- retrieved and its content hash re-verified.
alter table content.archive_records
  add column if not exists last_verified_at timestamptz;

-- Backend roles need access to the new table/columns.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'decipedia_backend') then
    grant select, insert on content.claim_status_events to decipedia_backend;
    grant update (last_verified_at) on content.archive_records to decipedia_backend;
    grant select, insert, update, delete on content.claim_disputes to decipedia_backend;
    grant select, insert, update on content.article_translations to decipedia_backend;
    grant select, insert, update on content.reviewer_qualifications to decipedia_backend;
  end if;
  if exists (select 1 from pg_roles where rolname = 'decipedia_indexer') then
    grant select, insert on content.claim_status_events to decipedia_indexer;
    grant select, insert on content.archive_records to decipedia_indexer;
    grant select, insert, update on content.article_translations to decipedia_indexer;
  end if;
end $$;
