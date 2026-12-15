-- Reputation idempotency: every reputation event carries a caller-supplied
-- idempotency key so retries and repeated triggers cannot mint unlimited
-- reputation. The key is unique per event kind + subject.

alter table content.contributor_reputation_events
  add column if not exists idempotency_key text;

create unique index if not exists contributor_reputation_events_idempotency_key_idx
  on content.contributor_reputation_events (idempotency_key)
  where idempotency_key is not null;
