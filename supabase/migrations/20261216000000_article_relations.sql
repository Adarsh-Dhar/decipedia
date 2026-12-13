-- Article relationships for the knowledge graph.
--
-- Relationships are proposed by contributors and accepted or rejected by an
-- author of either connected article. Only 'accepted' rows are established
-- graph edges; 'proposed' and 'rejected' rows remain as moderation history.
-- Self-links and duplicate (source, target, type) proposals are rejected by
-- constraints and service checks.

create table content.article_relations (
  id uuid primary key default gen_random_uuid(),
  source_article_id uuid not null references content.articles (id) on delete cascade,
  target_article_id uuid not null references content.articles (id) on delete cascade,
  relation_type text not null check (relation_type in ('related', 'prerequisite', 'builds_on', 'extends', 'contradicts')),
  created_by uuid references content.contributors (id) on delete set null,
  proposer_address text not null,
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'rejected')),
  decided_by uuid references content.contributors (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (source_article_id <> target_article_id)
);

-- One live proposal per ordered pair + type. Rejected proposals may be
-- re-proposed because they no longer occupy the 'proposed' slot.
create unique index article_relations_proposed_idx
  on content.article_relations (source_article_id, target_article_id, relation_type)
  where status = 'proposed';

create index article_relations_source_idx
  on content.article_relations (source_article_id) where status = 'accepted';

create index article_relations_target_idx
  on content.article_relations (target_article_id) where status = 'accepted';

create index article_relations_proposer_idx
  on content.article_relations (proposer_address, created_at desc);

revoke all on content.article_relations from public, anon, authenticated;

grant select, insert, update on content.article_relations to decipedia_backend;
grant select, insert, update on content.article_relations to postgres;
