-- Confirmation idempotency: a chain indexer may retry
-- recordChainConfirmation() after network timeouts or restarts. These
-- constraints make retries safe at the database level:
--
-- * at most one 'revision-published' activity event per revision, so a retry
--   can never duplicate the public confirmation event;
-- * at most one notification per (recipient, source event), so a retry can
--   never notify the same user twice for the same confirmation.
--
-- The indexing service additionally treats 'verified' as terminal and
-- returns early on repeat confirmations, so these indexes are the last line
-- of defense against concurrent or replayed indexer runs.

create unique index if not exists activity_events_revision_published_uq
  on content.activity_events (revision_id)
  where type = 'revision-published' and revision_id is not null;

create unique index if not exists notifications_source_event_uq
  on content.notifications (recipient_user_id, source_event_id)
  where source_event_id is not null;
