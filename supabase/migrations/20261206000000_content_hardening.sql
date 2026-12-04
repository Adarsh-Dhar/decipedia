-- Content platform hardening: immutable revisions and contributor claim tokens.
--
-- article_revisions rows are historical snapshots. Their content columns may
-- never change and rows may never be deleted; the only permitted UPDATE is to
-- verification_status / transaction_hash, which a trusted chain indexer sets
-- after independently confirming the transaction. DELETE is always rejected,
-- including cascades from content.articles (articles are retired via
-- status = 'hidden', never hard-deleted).
--
-- contributors.claim_token_hash stores the SHA-256 hex digest of an
-- out-of-band claim token. A token proves the bearer was authorized by the
-- profile owner (or an administrator) to link the profile to their account;
-- the plaintext token is never stored.
--
-- Deployment note: in production the backend should connect with a dedicated
-- non-owner role granted only the DML it needs, so application code cannot
-- disable the trigger or bypass these guarantees.

alter table content.contributors
  add column if not exists claim_token_hash text;

create or replace function content.reject_article_revision_mutation()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'content.article_revisions is immutable: revisions cannot be deleted'
      using errcode = 'restrict_violation';
  end if;

  -- Content snapshot columns are immutable. Only verification_status and
  -- transaction_hash may be updated, and only by the trusted indexer path.
  if new.id is distinct from old.id
     or new.article_id is distinct from old.article_id
     or new.revision_number is distinct from old.revision_number
     or new.author_id is distinct from old.author_id
     or new.title is distinct from old.title
     or new.summary is distinct from old.summary
     or new.topic_id is distinct from old.topic_id
     or new.tags is distinct from old.tags
     or new.content is distinct from old.content
     or new.reference_urls is distinct from old.reference_urls
     or new.revision_summary is distinct from old.revision_summary
     or new.content_hash is distinct from old.content_hash
     or new.previous_content_hash is distinct from old.previous_content_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'content.article_revisions is immutable: only verification_status and transaction_hash may change'
      using errcode = 'restrict_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists article_revisions_immutable on content.article_revisions;
create trigger article_revisions_immutable
  before update or delete on content.article_revisions
  for each row execute function content.reject_article_revision_mutation();
