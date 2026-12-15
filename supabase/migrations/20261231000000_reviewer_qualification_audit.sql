-- Reviewer governance: append-only decision history for reviewer
-- qualifications. Every request, approval, rejection, revocation and
-- re-request is recorded with the acting contributor and a reason.

create table if not exists content.reviewer_qualification_events (
  id uuid primary key default gen_random_uuid(),
  contributor_id uuid not null,
  topic_id uuid not null,
  from_status text check (from_status is null or from_status in ('pending', 'approved', 'rejected', 'revoked')),
  to_status text not null check (to_status in ('pending', 'approved', 'rejected', 'revoked')),
  actor_contributor_id uuid,
  reason text check (reason is null or char_length(reason) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists reviewer_qualification_events_contributor_idx
  on content.reviewer_qualification_events (contributor_id, topic_id, created_at);
create index if not exists reviewer_qualification_events_topic_idx
  on content.reviewer_qualification_events (topic_id, created_at);

-- Append-only enforcement: no role may update or delete event rows, and a
-- trigger blocks it even for table owners.
create or replace function content.prevent_qualification_event_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'reviewer_qualification_events is append-only';
end;
$$;

drop trigger if exists reviewer_qualification_events_no_update on content.reviewer_qualification_events;
create trigger reviewer_qualification_events_no_update
  before update or delete on content.reviewer_qualification_events
  for each row execute function content.prevent_qualification_event_mutation();

revoke all on content.reviewer_qualification_events from public, anon, authenticated;
grant select, insert on content.reviewer_qualification_events to decipedia_backend;
grant select on content.reviewer_qualification_events to decipedia_indexer;
