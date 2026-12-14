-- Community review workflow: members flag curated articles for steward review.
-- flagged_at set = awaiting review; reviewed_at set = steward recorded a review
-- (the flag is cleared at that point). Both stay null for unreviewed entries.

alter table content.community_articles
  add column if not exists flagged_at timestamptz,
  add column if not exists flagged_by_id uuid references content.contributors (id),
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by_id uuid references content.contributors (id),
  add column if not exists review_note text check (review_note is null or char_length(review_note) <= 1000);

create index if not exists community_articles_review_queue_idx
  on content.community_articles (community_id, flagged_at)
  where flagged_at is not null;
