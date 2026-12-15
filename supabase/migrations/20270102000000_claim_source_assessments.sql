-- Source-to-claim verification: multiple sources per claim plus human
-- support assessments. A reachable URL is not evidence a claim is true —
-- reviewers formally record whether a source supports the claim.

create table if not exists content.claim_sources (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references content.article_claims (id) on delete cascade,
  revision_id uuid not null references content.article_revisions (id) on delete cascade,
  reference_url text not null check (char_length(reference_url) between 1 and 2000),
  source_type text not null default 'reference'
    check (source_type in ('reference', 'evidence', 'external')),
  created_by_id uuid references content.contributors (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists claim_sources_claim_idx
  on content.claim_sources (claim_id, created_at);
create unique index if not exists claim_sources_dedupe_idx
  on content.claim_sources (claim_id, reference_url, source_type);

create table if not exists content.claim_source_assessments (
  id uuid primary key default gen_random_uuid(),
  claim_source_id uuid not null references content.claim_sources (id) on delete cascade,
  claim_id uuid not null references content.article_claims (id) on delete cascade,
  assessor_id uuid references content.contributors (id) on delete set null,
  verdict text not null check (verdict in (
    'supports', 'partially_supports', 'contradicts', 'not_relevant', 'quality_concern'
  )),
  rationale text check (rationale is null or char_length(rationale) <= 2000),
  created_at timestamptz not null default now(),
  superseded_at timestamptz
);
create index if not exists claim_source_assessments_source_idx
  on content.claim_source_assessments (claim_source_id, created_at);
create index if not exists claim_source_assessments_claim_idx
  on content.claim_source_assessments (claim_id, created_at);
-- One live assessment per assessor per source; history is preserved via
-- superseded_at rather than deletion.
create unique index if not exists claim_source_assessments_live_idx
  on content.claim_source_assessments (claim_source_id, assessor_id)
  where superseded_at is null;

-- Backfill: migrate existing claim reference_index / evidence_urls into
-- claim_sources so every claim has explicit source rows.
insert into content.claim_sources (claim_id, revision_id, reference_url, source_type, created_by_id, created_at)
select cl.id, cl.revision_id, r.reference_urls[cl.reference_index + 1], 'reference',
       cl.created_by_id, cl.created_at
  from content.article_claims cl
  join content.article_revisions r on r.id = cl.revision_id
 where cl.reference_index is not null
   and cl.reference_index >= 0
   and cl.reference_index < coalesce(array_length(r.reference_urls, 1), 0)
   and r.reference_urls[cl.reference_index + 1] is not null
on conflict do nothing;

insert into content.claim_sources (claim_id, revision_id, reference_url, source_type, created_by_id, created_at)
select cl.id, cl.revision_id, url, 'evidence', cl.created_by_id, cl.created_at
  from content.article_claims cl
  cross join lateral unnest(cl.evidence_urls) as url
 where cl.deleted_at is null
on conflict do nothing;

revoke all on content.claim_sources, content.claim_source_assessments
  from public, anon, authenticated;
grant select, insert, update on content.claim_sources to decipedia_backend;
grant select, insert, update on content.claim_source_assessments to decipedia_backend;
grant select on content.claim_sources, content.claim_source_assessments to decipedia_indexer;
