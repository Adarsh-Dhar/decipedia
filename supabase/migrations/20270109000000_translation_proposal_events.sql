-- Translation proposal event history: an append-only audit trail of every
-- proposal lifecycle transition. translation_proposals remains the
-- current-state record; this table preserves what resubmission and review
-- decisions overwrote (status, reviewer, reason, bound revision, hash).

create table if not exists content.translation_proposal_events (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references content.translation_proposals (id) on delete cascade,
  from_status text check (from_status is null or from_status in (
    'draft', 'pending_review', 'approved', 'rejected', 'outdated', 'withdrawn'
  )),
  to_status text not null check (to_status in (
    'draft', 'pending_review', 'approved', 'rejected', 'outdated', 'withdrawn'
  )),
  actor_id uuid references content.contributors (id) on delete set null,
  action text not null check (action in (
    'created', 'submitted', 'resubmitted', 'approved', 'rejected', 'withdrawn', 'outdated'
  )),
  reason text check (reason is null or char_length(reason) <= 2000),
  source_revision_id uuid references content.article_revisions (id) on delete set null,
  target_article_id uuid references content.articles (id) on delete set null,
  translated_content_hash text,
  created_at timestamptz not null default now()
);
create index if not exists translation_proposal_events_proposal_idx
  on content.translation_proposal_events (proposal_id, created_at, id);

-- Append-only enforcement: no role may update or delete event rows, and a
-- trigger blocks it even for table owners.
create or replace function content.prevent_translation_proposal_event_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'translation_proposal_events is append-only';
end;
$$;

drop trigger if exists translation_proposal_events_no_update on content.translation_proposal_events;
create trigger translation_proposal_events_no_update
  before update or delete on content.translation_proposal_events
  for each row execute function content.prevent_translation_proposal_event_mutation();

revoke all on content.translation_proposal_events from public, anon, authenticated;
grant select, insert on content.translation_proposal_events to decipedia_backend;
grant select on content.translation_proposal_events to decipedia_indexer;
