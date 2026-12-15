-- Independent source-quality assessments.
--
-- claim_source_assessments verdicts answer "does this source support this
-- claim?" — a reliable source can still contradict an inaccurate claim.
-- Source reliability is a different question: "how good is this source?"
-- These rows record that assessment across four dimensions — authority,
-- primary vs secondary material, peer-review status and methodological
-- quality — so the transparency index can score source reliability
-- without reusing claim-support verdicts.

create table if not exists content.source_quality_assessments (
  id uuid primary key default gen_random_uuid(),
  claim_source_id uuid not null references content.claim_sources (id) on delete cascade,
  claim_id uuid not null references content.article_claims (id) on delete cascade,
  assessor_id uuid references content.contributors (id) on delete set null,
  authority text not null default 'unknown'
    check (authority in ('high', 'medium', 'low', 'unknown')),
  source_kind text not null default 'unknown'
    check (source_kind in ('primary', 'secondary', 'tertiary', 'unknown')),
  peer_reviewed text not null default 'unknown'
    check (peer_reviewed in ('yes', 'no', 'unknown')),
  methodology text not null default 'unknown'
    check (methodology in ('rigorous', 'adequate', 'weak', 'unknown')),
  rationale text check (rationale is null or char_length(rationale) <= 2000),
  created_at timestamptz not null default now(),
  superseded_at timestamptz
);
create index if not exists source_quality_assessments_source_idx
  on content.source_quality_assessments (claim_source_id, created_at);
create index if not exists source_quality_assessments_claim_idx
  on content.source_quality_assessments (claim_id, created_at);
-- One live quality assessment per assessor per source; history is preserved
-- via superseded_at rather than deletion.
create unique index if not exists source_quality_assessments_live_idx
  on content.source_quality_assessments (claim_source_id, assessor_id)
  where superseded_at is null;

revoke all on content.source_quality_assessments
  from public, anon, authenticated;
grant select, insert, update on content.source_quality_assessments to decipedia_backend;
grant select on content.source_quality_assessments to decipedia_indexer;
