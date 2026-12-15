-- Translation proposals: a reviewable lifecycle for translated articles.
-- A proposal records the exact source revision it translates; when the
-- source article moves forward the proposal can be flagged outdated instead
-- of silently drifting.

create table if not exists content.translation_proposals (
  id uuid primary key default gen_random_uuid(),
  source_article_id uuid not null references content.articles (id) on delete cascade,
  source_revision_id uuid references content.article_revisions (id) on delete set null,
  target_article_id uuid references content.articles (id) on delete set null,
  target_language text not null check (char_length(target_language) between 2 and 12),
  translated_content_hash text,
  proposed_by_id uuid references content.contributors (id) on delete set null,
  status text not null default 'draft'
    check (status in ('draft', 'pending_review', 'approved', 'rejected', 'outdated', 'withdrawn')),
  reviewed_by_id uuid references content.contributors (id) on delete set null,
  decision_reason text check (decision_reason is null or char_length(decision_reason) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index if not exists translation_proposals_source_idx
  on content.translation_proposals (source_article_id, status, created_at);
create index if not exists translation_proposals_target_idx
  on content.translation_proposals (target_article_id, status);
create index if not exists translation_proposals_proposer_idx
  on content.translation_proposals (proposed_by_id, status);

revoke all on content.translation_proposals from public, anon, authenticated;
grant select, insert, update on content.translation_proposals to decipedia_backend;
grant select on content.translation_proposals to decipedia_indexer;
