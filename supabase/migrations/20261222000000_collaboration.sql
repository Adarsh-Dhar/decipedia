-- Collaborative editing workspaces (#1 of the v13 completion plan).
--
-- A workspace is a shared, versioned draft of an article's current content.
-- Multiple accepted members save through an optimistic-locking
-- compare-and-swap on `version`; every successful save writes an immutable
-- collaboration_snapshots row. Submitting a workspace creates an ordinary
-- content.edit_proposals row whose proposal_contributors / revision_contributors
-- rows preserve co-author attribution through the existing review and merge
-- pipeline. Published article revisions are never modified here.

create table if not exists content.collaboration_workspaces (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references content.articles (id) on delete cascade,
  base_revision_id uuid not null references content.article_revisions (id),
  owner_id uuid not null references content.contributors (id),
  title text not null check (char_length(title) between 1 and 200),
  summary text not null default '' check (char_length(summary) <= 1000),
  topic text not null check (char_length(topic) between 1 and 500),
  tags text[] not null default '{}',
  content text not null default '' check (char_length(content) <= 200000),
  reference_urls text[] not null default '{}',
  version integer not null default 1 check (version > 0),
  status text not null default 'active' check (status in ('active', 'submitted', 'closed')),
  proposal_id uuid references content.edit_proposals (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists collaboration_workspaces_article_idx
  on content.collaboration_workspaces (article_id, status, created_at desc);
create index if not exists collaboration_workspaces_owner_idx
  on content.collaboration_workspaces (owner_id, created_at desc);

create table if not exists content.collaboration_members (
  workspace_id uuid not null references content.collaboration_workspaces (id) on delete cascade,
  contributor_id uuid not null references content.contributors (id) on delete cascade,
  role text not null default 'editor' check (role in ('owner', 'editor')),
  status text not null default 'invited' check (status in ('invited', 'accepted', 'removed')),
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (workspace_id, contributor_id)
);
create index if not exists collaboration_members_contributor_idx
  on content.collaboration_members (contributor_id, status);

-- Immutable history of shared saves. (workspace_id, version) is unique so a
-- retried save can never double-record a version.
create table if not exists content.collaboration_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references content.collaboration_workspaces (id) on delete cascade,
  version integer not null check (version > 0),
  editor_id uuid references content.contributors (id) on delete set null,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, version)
);
create index if not exists collaboration_snapshots_workspace_idx
  on content.collaboration_snapshots (workspace_id, version desc);

-- Co-authors of a submitted proposal. The proposer is also recorded here with
-- role 'proposer'; other accepted workspace members become 'collaborator'.
create table if not exists content.proposal_contributors (
  proposal_id uuid not null references content.edit_proposals (id) on delete cascade,
  contributor_id uuid not null references content.contributors (id) on delete cascade,
  role text not null default 'collaborator' check (role in ('proposer', 'collaborator')),
  created_at timestamptz not null default now(),
  primary key (proposal_id, contributor_id)
);
create index if not exists proposal_contributors_contributor_idx
  on content.proposal_contributors (contributor_id);

-- Post-merge attribution: copied from proposal_contributors by the indexer
-- when the merge transaction is confirmed, plus the merging contributor as
-- 'merger'. Survives proposal deletion so revision credit is permanent.
create table if not exists content.revision_contributors (
  revision_id uuid not null references content.article_revisions (id) on delete cascade,
  contributor_id uuid not null references content.contributors (id) on delete cascade,
  role text not null check (role in ('proposer', 'collaborator', 'merger')),
  created_at timestamptz not null default now(),
  primary key (revision_id, contributor_id, role)
);
create index if not exists revision_contributors_contributor_idx
  on content.revision_contributors (contributor_id);

revoke all on
  content.collaboration_workspaces, content.collaboration_members,
  content.collaboration_snapshots, content.proposal_contributors,
  content.revision_contributors
  from public, anon, authenticated;

-- The API role owns the whole collaboration lifecycle except the final
-- revision_contributors write, which only the indexer performs after it has
-- verified the merge transaction on-chain.
grant select, insert, update, delete on
  content.collaboration_workspaces, content.collaboration_members,
  content.collaboration_snapshots, content.proposal_contributors
  to decipedia_backend;
grant select on content.revision_contributors to decipedia_backend;

grant select on content.proposal_contributors to decipedia_indexer;
grant insert on content.revision_contributors to decipedia_indexer;
