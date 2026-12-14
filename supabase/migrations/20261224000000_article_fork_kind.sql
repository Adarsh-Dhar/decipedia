-- Article forks (#5 of the v13 completion plan).
--
-- The Gno realm now has a ForkArticle entrypoint that creates a new article
-- owned by the caller and records the (source slug, source revision content
-- hash) origin immutably in realm state. Publications of kind
-- 'article-fork' carry that origin in their snapshot; the indexer only
-- writes content.article_forks after verifying the transaction and the
-- realm's forkOf record.

alter table content.publication_intents
  drop constraint if exists publication_intents_kind_check;
alter table content.publication_intents
  add constraint publication_intents_kind_check
  check (kind in ('article-create', 'article-revision', 'proposal-merge', 'article-fork'));

-- "Which articles forked this one" is the hot read path for the forks list.
create index if not exists article_forks_source_idx
  on content.article_forks (source_article_id, created_at desc);
