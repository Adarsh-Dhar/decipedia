-- Article review requests and reviews.
--
-- Reviews are community editorial signals layered on top of immutable
-- article revisions. They never modify content.article_revisions: each review
-- pins the exact revision it evaluated via revision_id, and the immutable
-- trigger keeps the snapshot untouched.
--
--   content.article_review_requests — an open/closed/withdrawn request for a
--     contributor community to review a specific revision.
--   content.article_reviews — append-only verdicts submitted against a
--     request. The backend role gets SELECT/INSERT only, so reviews can
--     never be edited or deleted through the API.

create table content.article_review_requests (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references content.articles (id) on delete cascade,
  revision_id uuid not null,
  requester_contributor_id uuid not null references content.contributors (id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'closed', 'withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (article_id, revision_id)
    references content.article_revisions (article_id, id)
    on delete cascade
);

-- At most one open request per revision.
create unique index article_review_requests_open_idx
  on content.article_review_requests (revision_id)
  where status = 'open';

create index article_review_requests_article_idx
  on content.article_review_requests (article_id, created_at desc);

create index article_review_requests_requester_idx
  on content.article_review_requests (requester_contributor_id, created_at desc);

create table content.article_reviews (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references content.article_review_requests (id) on delete cascade,
  reviewer_contributor_id uuid not null references content.contributors (id) on delete cascade,
  verdict text not null check (verdict in ('approved', 'changes_requested', 'rejected')),
  summary text not null default '',
  created_at timestamptz not null default now(),
  unique (request_id, reviewer_contributor_id)
);

create index article_reviews_request_idx
  on content.article_reviews (request_id, created_at desc);

create index article_reviews_reviewer_idx
  on content.article_reviews (reviewer_contributor_id, created_at desc);

revoke all on content.article_review_requests, content.article_reviews
  from public, anon, authenticated;

-- Requests may transition open -> closed/withdrawn, so the backend role needs
-- UPDATE on requests only. Reviews are append-only: SELECT + INSERT.
grant select, insert, update on content.article_review_requests to decipedia_backend;
grant select, insert on content.article_reviews to decipedia_backend;
grant select, insert, update on content.article_review_requests to postgres;
grant select, insert on content.article_reviews to postgres;
