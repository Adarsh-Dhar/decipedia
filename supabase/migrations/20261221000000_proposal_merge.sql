-- Allow 'proposal-merge' publication intents.
--
-- Merging an approved edit proposal signs PublishReviewedRevision on the Gno
-- realm (owner or granted editor), carrying the proposer address and the
-- review-bundle commitment recorded on content.edit_proposals.review_hash.
-- The indexer already verifies this function name and writes
-- content.revision_attributions / content.article_forks on confirmation.

alter table content.publication_intents
  drop constraint if exists publication_intents_kind_check;

alter table content.publication_intents
  add constraint publication_intents_kind_check
  check (kind in ('article-create', 'article-revision', 'proposal-merge'));
