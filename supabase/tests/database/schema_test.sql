-- pgTAP coverage for the Decipedia content schema.
-- Run with: pnpm exec supabase test db

begin;

-- Fixtures (rolled back with this transaction).
insert into content.topics (id, slug, name)
values ('11111111-1111-1111-1111-111111111111', 'pgtap-topic', 'pgTAP Topic');

insert into content.contributors (id, owner_address, username, name)
values (
  '22222222-2222-2222-2222-222222222222',
  'g1pgtapowner000000000000000000000000000000',
  'pgtapuser',
  'pgTAP User'
);

insert into content.articles (id, slug)
values ('33333333-3333-3333-3333-333333333333', 'pgtap-article');

insert into content.communities (id, slug, name, created_by_id)
values (
  '77777777-7777-7777-7777-777777777777',
  'pgtap-community',
  'pgTAP Community',
  '22222222-2222-2222-2222-222222222222'
);

insert into content.article_revisions (
  id, article_id, revision_number, author_id, title, content
) values (
  '44444444-4444-4444-4444-444444444444',
  '33333333-3333-3333-3333-333333333333',
  1,
  '22222222-2222-2222-2222-222222222222',
  'pgTAP Article',
  'body'
);

select plan(104);

-- Schema and tables ---------------------------------------------------------

select ok(
  exists(select 1 from information_schema.schemata where schema_name = 'content'),
  'content schema exists'
);

select has_table('content', 'topics', 'content.topics exists');
select has_table('content', 'contributors', 'content.contributors exists');
select has_table('content', 'articles', 'content.articles exists');
select has_table('content', 'article_revisions', 'content.article_revisions exists');
select has_table('content', 'activity_events', 'content.activity_events exists');
select has_table('content', 'notifications', 'content.notifications exists');
select has_table('content', 'search_documents', 'content.search_documents exists');
select has_table('content', 'publication_intents', 'content.publication_intents exists');
select has_table('content', 'account_drafts', 'content.account_drafts exists');
select has_table('content', 'account_bookmarks', 'content.account_bookmarks exists');
select has_table('content', 'account_preferences', 'content.account_preferences exists');
select has_table('content', 'auth_challenges', 'content.auth_challenges exists');
select has_table('content', 'auth_sessions', 'content.auth_sessions exists');
select has_table('content', 'article_review_requests', 'content.article_review_requests exists');
select has_table('content', 'article_reviews', 'content.article_reviews exists');
select has_table('content', 'reference_checks', 'content.reference_checks exists');
select has_table('content', 'article_discussions', 'content.article_discussions exists');
select has_table('content', 'discussion_reports', 'content.discussion_reports exists');
select has_table('content', 'article_relations', 'content.article_relations exists');

-- Wallet-address identity ---------------------------------------------------

select has_column('content', 'contributors', 'owner_address', 'contributors.owner_address exists');
select has_column('content', 'notifications', 'recipient_address', 'notifications.recipient_address exists');
select has_column('content', 'publication_intents', 'owner_address', 'publication_intents.owner_address exists');

select ok(
  not exists(
    select 1 from information_schema.columns
    where table_schema = 'content'
      and table_name = 'contributors'
      and column_name = 'auth_user_id'
  ),
  'contributors.auth_user_id was renamed to owner_address'
);

select ok(
  not exists(
    select 1 from information_schema.columns
    where table_schema = 'content'
      and table_name = 'notifications'
      and column_name = 'recipient_user_id'
  ),
  'notifications.recipient_user_id was renamed to recipient_address'
);

select ok(
  not exists(
    select 1 from information_schema.columns
    where table_schema = 'content'
      and table_name = 'publication_intents'
      and column_name = 'owner_user_id'
  ),
  'publication_intents.owner_user_id was renamed to owner_address'
);

-- Idempotency, immutability, and roles --------------------------------------

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'publication_intents'
      and indexname = 'publication_active_slug_unique'
  ),
  'publication_active_slug_unique index exists'
);

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'publication_intents'
      and indexname = 'publication_transaction_unique'
  ),
  'publication_transaction_unique index exists'
);

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'activity_events'
      and indexname = 'activity_events_revision_published_uq'
  ),
  'activity_events_revision_published_uq index exists'
);

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'notifications'
      and indexname = 'notifications_source_event_uq'
  ),
  'notifications_source_event_uq index exists'
);

select ok(
  exists(
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'content'
      and c.relname = 'article_revisions'
      and t.tgname = 'article_revisions_immutable'
      and not t.tgisinternal
  ),
  'article_revisions_immutable trigger exists'
);

select ok(
  exists(
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'content'
      and p.proname = 'reject_article_revision_mutation'
  ),
  'content.reject_article_revision_mutation function exists'
);

select ok(
  exists(select 1 from pg_roles where rolname = 'decipedia_backend'),
  'decipedia_backend role exists'
);

select ok(
  exists(select 1 from pg_roles where rolname = 'decipedia_indexer'),
  'decipedia_indexer role exists'
);

-- Behavioral checks ---------------------------------------------------------

select lives_ok(
  $$
    update content.article_revisions
       set verification_status = 'verified',
           transaction_hash = 'pgtap-tx'
     where id = '44444444-4444-4444-4444-444444444444';
  $$,
  'verification columns may be updated'
);

select throws_ok(
  $$
    update content.article_revisions
       set title = 'changed'
     where id = '44444444-4444-4444-4444-444444444444';
  $$,
  '23001',
  'content.article_revisions is immutable: only verification_status and transaction_hash may change',
  'revision content columns are immutable'
);

select throws_ok(
  $$
    delete from content.article_revisions
     where id = '44444444-4444-4444-4444-444444444444';
  $$,
  '23001',
  'content.article_revisions is immutable: revisions cannot be deleted',
  'revisions cannot be deleted'
);

select throws_ok(
  $$
    insert into content.topics (slug, name)
    values ('pgtap-topic', 'Duplicate');
  $$,
  '23505',
  'duplicate key value violates unique constraint "topics_slug_key"',
  'topic slugs are unique'
);

select throws_ok(
  $$
    insert into content.articles (slug, status)
    values ('pgtap-bad-status', 'archived');
  $$,
  '23514',
  'new row for relation "articles" violates check constraint "articles_status_check"',
  'article status is restricted to published/hidden'
);

select throws_ok(
  $$
    insert into content.publication_intents (
      owner_address, contributor_id, kind, slug, snapshot, content_hash,
      expected_wallet_address, chain_id, realm_path, idempotency_key,
      expires_at, status
    ) values (
      'g1pgtapowner000000000000000000000000000000',
      '22222222-2222-2222-2222-222222222222',
      'article-create',
      'pgtap-intent',
      '{}'::jsonb,
      'hash',
      'g1pgtapowner000000000000000000000000000000',
      'test',
      'g1abc',
      'pgtap-key-1',
      now() + interval '1 hour',
      'bogus'
    );
  $$,
  '23514',
  'new row for relation "publication_intents" violates check constraint "publication_intents_status_check"',
  'publication intent status is constrained'
);

select throws_ok(
  $$
    insert into content.account_preferences (owner_address, theme)
    values ('g1pgtapowner000000000000000000000000000000', 'neon');
  $$,
  '23514',
  'new row for relation "account_preferences" violates check constraint "account_preferences_theme_check"',
  'preference theme is restricted to light/dark/system'
);

-- Community feature columns -------------------------------------------------

select has_column('content', 'account_preferences', 'notify_article_updates', 'account_preferences.notify_article_updates exists');
select has_column('content', 'account_preferences', 'notify_review_activity', 'account_preferences.notify_review_activity exists');
select has_column('content', 'account_preferences', 'notify_discussion_replies', 'account_preferences.notify_discussion_replies exists');
select has_column('content', 'account_preferences', 'notify_followed_topics', 'account_preferences.notify_followed_topics exists');

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'article_review_requests'
      and indexname = 'article_review_requests_open_idx'
  ),
  'article_review_requests_open_idx index exists'
);

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'article_reviews'
      and indexname = 'article_reviews_request_id_reviewer_contributor_id_key'
  ),
  'one review per reviewer per request is enforced'
);

-- Discussion moderation schema ------------------------------------------------

select has_table('content', 'moderators', 'content.moderators exists');
select has_table('content', 'discussion_moderation_actions', 'content.discussion_moderation_actions exists');

select has_column('content', 'moderators', 'owner_address', 'moderators.owner_address exists');
select has_column('content', 'discussion_reports', 'resolved_by_address', 'discussion_reports.resolved_by_address exists');
select has_column('content', 'discussion_reports', 'resolved_at', 'discussion_reports.resolved_at exists');
select has_column('content', 'discussion_reports', 'resolution_note', 'discussion_reports.resolution_note exists');
select has_column('content', 'discussion_moderation_actions', 'actor_address', 'moderation actions record actor_address');

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'discussion_moderation_actions'
      and indexname = 'discussion_moderation_actions_discussion_idx'
  ),
  'discussion_moderation_actions_discussion_idx index exists'
);

select ok(
  exists(select 1 from pg_roles where rolname = 'decipedia_reference_checker'),
  'decipedia_reference_checker role exists'
);

select ok(
  has_table_privilege('decipedia_reference_checker', 'content.reference_checks', 'INSERT')
  and has_table_privilege('decipedia_reference_checker', 'content.reference_checks', 'UPDATE')
  and has_table_privilege('decipedia_reference_checker', 'content.article_revisions', 'SELECT')
  and not has_table_privilege('decipedia_reference_checker', 'content.articles', 'INSERT'),
  'reference checker role has least-privilege grants'
);

select ok(
  has_table_privilege('decipedia_backend', 'content.moderators', 'SELECT')
  and has_table_privilege('decipedia_backend', 'content.discussion_reports', 'UPDATE')
  and has_table_privilege('decipedia_backend', 'content.discussion_moderation_actions', 'INSERT')
  and not has_table_privilege('decipedia_backend', 'content.moderators', 'INSERT'),
  'backend role can moderate but not grant moderator status'
);

select ok(
  has_table_privilege('decipedia_indexer', 'content.account_preferences', 'SELECT')
  and not has_table_privilege('decipedia_indexer', 'content.account_preferences', 'UPDATE'),
  'indexer may read notification preferences but not modify them'
);

-- Roadmap tables: proposals, forks, communities, embeddings, learning ------
-- paths, governance, API keys, certificates, collaboration ------------------

select has_table('content', 'edit_proposals', 'content.edit_proposals exists');
select has_table('content', 'proposal_reviews', 'content.proposal_reviews exists');
select has_table('content', 'revision_attributions', 'content.revision_attributions exists');
select has_table('content', 'article_forks', 'content.article_forks exists');
select has_table('content', 'claim_disputes', 'content.claim_disputes exists');
select has_table('content', 'article_retractions', 'content.article_retractions exists');
select has_table('content', 'communities', 'content.communities exists');
select has_table('content', 'community_members', 'content.community_members exists');
select has_table('content', 'community_articles', 'content.community_articles exists');
select has_table('content', 'article_embeddings', 'content.article_embeddings exists');
select has_table('content', 'embedding_failures', 'content.embedding_failures exists');
select has_table('content', 'learning_paths', 'content.learning_paths exists');
select has_table('content', 'learning_path_items', 'content.learning_path_items exists');
select has_table('content', 'account_path_progress', 'content.account_path_progress exists');
select has_table('content', 'governance_proposals', 'content.governance_proposals exists');
select has_table('content', 'governance_votes', 'content.governance_votes exists');
select has_table('content', 'api_keys', 'content.api_keys exists');
select has_table('content', 'api_key_windows', 'content.api_key_windows exists');
select has_table('content', 'attribution_certificates', 'content.attribution_certificates exists');
select has_table('content', 'collaboration_workspaces', 'content.collaboration_workspaces exists');
select has_table('content', 'collaboration_members', 'content.collaboration_members exists');
select has_table('content', 'collaboration_snapshots', 'content.collaboration_snapshots exists');
select has_table('content', 'proposal_contributors', 'content.proposal_contributors exists');
select has_table('content', 'revision_contributors', 'content.revision_contributors exists');

select has_column('content', 'community_articles', 'flagged_at', 'community_articles.flagged_at exists');
select has_column('content', 'community_articles', 'flagged_by_id', 'community_articles.flagged_by_id exists');
select has_column('content', 'community_articles', 'reviewed_at', 'community_articles.reviewed_at exists');
select has_column('content', 'community_articles', 'reviewed_by_id', 'community_articles.reviewed_by_id exists');
select has_column('content', 'community_articles', 'review_note', 'community_articles.review_note exists');

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'community_articles'
      and indexname = 'community_articles_review_queue_idx'
  ),
  'community_articles_review_queue_idx index exists'
);

select ok(
  exists(
    select 1 from pg_indexes
    where schemaname = 'content'
      and tablename = 'article_embeddings'
      and indexname = 'article_embeddings_hnsw_idx'
  ),
  'article_embeddings_hnsw_idx index exists'
);

-- Constraint checks ---------------------------------------------------------

select throws_ok(
  $$
    insert into content.communities (slug, name, created_by_id)
    values ('Bad Slug!', 'Bad', '22222222-2222-2222-2222-222222222222');
  $$,
  '23514',
  null,
  'community slugs must be lowercase kebab-case'
);

select throws_ok(
  $$
    insert into content.community_members (community_id, contributor_id, role)
    values ('77777777-7777-7777-7777-777777777777', '22222222-2222-2222-2222-222222222222', 'admin');
  $$,
  '23514',
  null,
  'community member role is restricted to member/steward'
);

select throws_ok(
  $$
    insert into content.learning_paths (slug, title, author_id, status)
    values ('pgtap-path', 'Path', '22222222-2222-2222-2222-222222222222', 'live');
  $$,
  '23514',
  null,
  'learning path status is restricted to draft/published/archived'
);

select throws_ok(
  $$
    insert into content.governance_proposals (title, body, author_id, closes_at)
    values ('Bad window', 'Body', '22222222-2222-2222-2222-222222222222', now() - interval '1 day');
  $$,
  '23514',
  null,
  'governance proposal closes_at must be after opens_at'
);

select throws_ok(
  $$
    insert into content.api_keys (owner_address, name, key_prefix, key_hash)
    values ('g1pgtapowner000000000000000000000000000000', 'Bad', 'dcp_live_x', 'not-a-hash');
  $$,
  '23514',
  null,
  'api key hashes must be sha256 hex'
);

select lives_ok(
  $$
    insert into content.governance_proposals (id, title, body, author_id, closes_at)
    values ('55555555-5555-5555-5555-555555555555', 'Quorum test', 'Body',
            '22222222-2222-2222-2222-222222222222', now() + interval '7 days');
  $$,
  'a valid governance proposal inserts'
);

select lives_ok(
  $$
    insert into content.governance_votes (proposal_id, voter_id, choice)
    values ('55555555-5555-5555-5555-555555555555', '22222222-2222-2222-2222-222222222222', 'for');
  $$,
  'a governance vote inserts'
);

select throws_ok(
  $$
    insert into content.governance_votes (proposal_id, voter_id, choice)
    values ('55555555-5555-5555-5555-555555555555', '22222222-2222-2222-2222-222222222222', 'for');
  $$,
  '23505',
  null,
  'one vote per contributor per proposal is enforced'
);

select throws_ok(
  $$
    insert into content.governance_votes (proposal_id, voter_id, choice)
    values ('55555555-5555-5555-5555-555555555555', '66666666-6666-6666-6666-666666666666', 'maybe');
  $$,
  '23514',
  null,
  'governance vote choice is restricted to for/against/abstain'
);

-- Role permissions ----------------------------------------------------------

select ok(
  has_table_privilege('decipedia_backend', 'content.communities', 'SELECT')
  and has_table_privilege('decipedia_backend', 'content.community_members', 'INSERT')
  and has_table_privilege('decipedia_backend', 'content.community_articles', 'DELETE')
  and has_table_privilege('decipedia_backend', 'content.learning_paths', 'UPDATE')
  and has_table_privilege('decipedia_backend', 'content.account_path_progress', 'INSERT'),
  'backend role can manage communities and learning paths'
);

select ok(
  has_table_privilege('decipedia_backend', 'content.governance_proposals', 'INSERT')
  and has_table_privilege('decipedia_backend', 'content.governance_votes', 'INSERT')
  and has_table_privilege('decipedia_backend', 'content.governance_votes', 'SELECT')
  and not has_table_privilege('decipedia_backend', 'content.governance_votes', 'UPDATE')
  and not has_table_privilege('decipedia_backend', 'content.governance_votes', 'DELETE'),
  'governance votes are insert-only for the backend role'
);

select ok(
  has_table_privilege('decipedia_indexer', 'content.article_forks', 'INSERT')
  and has_table_privilege('decipedia_indexer', 'content.revision_attributions', 'INSERT')
  and has_table_privilege('decipedia_indexer', 'content.edit_proposals', 'SELECT')
  and not has_table_privilege('decipedia_indexer', 'content.communities', 'INSERT')
  and not has_table_privilege('decipedia_indexer', 'content.governance_votes', 'INSERT'),
  'indexer records forks/attributions but cannot manage communities or votes'
);

select ok(
  not has_table_privilege('authenticated', 'content.communities', 'SELECT')
  and not has_table_privilege('authenticated', 'content.learning_paths', 'SELECT')
  and not has_table_privilege('authenticated', 'content.governance_proposals', 'SELECT')
  and not has_table_privilege('authenticated', 'content.api_keys', 'SELECT')
  and not has_table_privilege('anon', 'content.article_embeddings', 'SELECT'),
  'roadmap tables are not exposed to anon/authenticated roles'
);

select ok(
  not has_table_privilege('decipedia_backend', 'content.revision_attributions', 'INSERT')
  and has_table_privilege('decipedia_backend', 'content.revision_attributions', 'SELECT')
  and not has_table_privilege('decipedia_backend', 'content.article_forks', 'INSERT'),
  'backend reads fork/attribution data but only the indexer writes it'
);

select * from finish();

rollback;
