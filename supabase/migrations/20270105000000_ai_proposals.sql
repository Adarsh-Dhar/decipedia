-- AI proposals: every model-assisted output is stored as a reviewable
-- proposal. AI can suggest; only humans publish or verify.

create table if not exists content.ai_proposals (
  id uuid primary key default gen_random_uuid(),
  proposal_type text not null check (proposal_type in (
    'structure', 'improve', 'citations', 'claims', 'translate',
    'summary', 'quality', 'duplicates'
  )),
  owner_address text not null,
  draft_id uuid,
  article_id uuid references content.articles (id) on delete set null,
  revision_id uuid references content.article_revisions (id) on delete set null,
  requested_by_id uuid references content.contributors (id) on delete set null,
  provider text,
  model text,
  input_hash text,
  output jsonb not null default '{}'::jsonb,
  suggested_sources jsonb not null default '[]'::jsonb,
  status text not null default 'proposed'
    check (status in ('proposed', 'accepted', 'rejected', 'withdrawn')),
  reviewed_by_id uuid references content.contributors (id) on delete set null,
  decision_reason text check (decision_reason is null or char_length(decision_reason) <= 2000),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index if not exists ai_proposals_owner_idx
  on content.ai_proposals (owner_address, created_at desc);
create index if not exists ai_proposals_status_idx
  on content.ai_proposals (status, created_at desc);

revoke all on content.ai_proposals from public, anon, authenticated;
grant select, insert, update on content.ai_proposals to decipedia_backend;
grant select on content.ai_proposals to decipedia_indexer;
