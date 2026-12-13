-- Platform gap features: richer source checks, bookmark collections and
-- reading progress, topic follows, and a source-health notification flag.
--
-- Source checks
--   content.reference_checks gains identifier/metadata columns (DOI, ISBN,
--   title, publisher, published date) and a details jsonb bag (etag,
--   last-modified, soft-404/paywall/content-drift flags). The status enum is
--   widened so "blocked" is no longer ambiguous: 401/403/429 map to
--   unauthorized/forbidden/rate_limited and content-level failures to
--   soft_404/paywall.
--   content.reference_check_events is an append-only log: every check
--   outcome is recorded, so link-health history survives re-checks.
--   A trigger on reference_checks notifies the revision author (when their
--   notify_source_health preference allows it) the first time a URL on one
--   of their articles transitions into an unhealthy state, throttled to one
--   notification per article per day.
--
-- Personal library
--   content.account_bookmark_collections groups bookmarks; bookmarks gain
--   collection_id, read_at and progress. A foreign key to articles.slug
--   removes orphaned saves: bookmarks for deleted articles cascade away and
--   new saves of unknown slugs are rejected by the service layer.
--   content.account_topic_follows stores which topics a wallet follows.

-- ---------------------------------------------------------------------------
-- Reference checks: wider status set, metadata columns, history table
-- ---------------------------------------------------------------------------

alter table content.reference_checks
  drop constraint if exists reference_checks_status_check;
alter table content.reference_checks
  add constraint reference_checks_status_check
  check (status in ('pending', 'reachable', 'redirected', 'broken', 'blocked',
                    'unauthorized', 'forbidden', 'rate_limited',
                    'soft_404', 'paywall'));

alter table content.reference_checks
  add column if not exists identifier_type text
    check (identifier_type is null or identifier_type in ('doi', 'isbn')),
  add column if not exists identifier text,
  add column if not exists title text,
  add column if not exists publisher text,
  add column if not exists published_date text,
  add column if not exists details jsonb not null default '{}';

create index if not exists reference_checks_identifier_idx
  on content.reference_checks (identifier_type, identifier)
  where identifier is not null;

create table if not exists content.reference_check_events (
  id uuid primary key default gen_random_uuid(),
  check_id uuid,
  revision_id uuid not null,
  url text not null,
  status text not null
    check (status in ('pending', 'reachable', 'redirected', 'broken', 'blocked',
                      'unauthorized', 'forbidden', 'rate_limited',
                      'soft_404', 'paywall')),
  http_status integer,
  final_url text,
  error_code text,
  details jsonb not null default '{}',
  checked_at timestamptz not null default now()
);

create index if not exists reference_check_events_revision_url_idx
  on content.reference_check_events (revision_id, url, checked_at desc);

revoke all on content.reference_check_events from public, anon, authenticated;
grant select, insert on content.reference_check_events to decipedia_backend;
grant select, insert on content.reference_check_events to decipedia_reference_checker;

-- ---------------------------------------------------------------------------
-- Source-health notifications
-- ---------------------------------------------------------------------------

alter table content.account_preferences
  add column if not exists notify_source_health boolean not null default true;

-- Fires for both the background checker and on-demand re-checks because both
-- write through content.reference_checks. Security definer so the least-
-- privilege checker role does not need direct grants on notifications,
-- contributors or account_preferences.
create or replace function content.notify_reference_check_break()
returns trigger
language plpgsql
security definer
set search_path = content, public
as $$
declare
  v_owner text;
  v_slug text;
  v_title text;
begin
  if new.status not in ('broken', 'blocked', 'unauthorized', 'forbidden',
                        'rate_limited', 'soft_404', 'paywall') then
    return new;
  end if;
  -- Only notify on a transition into an unhealthy state, not on every
  -- repeated failing check.
  if tg_op = 'UPDATE'
     and old.status in ('broken', 'blocked', 'unauthorized', 'forbidden',
                        'rate_limited', 'soft_404', 'paywall') then
    return new;
  end if;

  select c.owner_address, a.slug, rv.title
    into v_owner, v_slug, v_title
    from content.article_revisions rv
    join content.articles a on a.id = rv.article_id
    left join content.contributors c on c.id = rv.author_id
   where rv.id = new.revision_id;

  if v_owner is null then return new; end if;
  if exists (
    select 1 from content.account_preferences p
     where p.owner_address = v_owner and p.notify_source_health = false
  ) then return new; end if;
  -- Throttle: at most one source-health notification per article per day.
  if exists (
    select 1 from content.notifications n
     where n.recipient_address = v_owner
       and n.target_url = '/articles/' || v_slug
       and n.title = 'Source check failed'
       and n.created_at > now() - interval '24 hours'
  ) then return new; end if;

  insert into content.notifications (recipient_address, title, body, target_url)
  values (
    v_owner,
    'Source check failed',
    format('An automated check could not reach a reference on "%s" (%s).', v_title, new.url),
    '/articles/' || v_slug
  );
  return new;
end;
$$;

drop trigger if exists reference_checks_break_notify on content.reference_checks;
create trigger reference_checks_break_notify
  after insert or update on content.reference_checks
  for each row execute function content.notify_reference_check_break();

-- ---------------------------------------------------------------------------
-- Bookmark collections, reading progress, orphan fix
-- ---------------------------------------------------------------------------

create table if not exists content.account_bookmark_collections (
  id uuid primary key default gen_random_uuid(),
  owner_address text not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  share_token text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists account_bookmark_collections_owner_name_idx
  on content.account_bookmark_collections (owner_address, lower(name));

alter table content.account_bookmarks
  add column if not exists collection_id uuid
    references content.account_bookmark_collections (id) on delete set null,
  add column if not exists read_at timestamptz,
  add column if not exists progress integer
    check (progress is null or (progress >= 0 and progress <= 100));

create index if not exists account_bookmarks_collection_idx
  on content.account_bookmarks (collection_id)
  where collection_id is not null;

-- Orphaned saves pointed at slugs with no article row. Remove them, then pin
-- the column to articles.slug so future deletes cascade and unknown slugs
-- cannot be inserted.
delete from content.account_bookmarks b
 where not exists (select 1 from content.articles a where a.slug = b.article_slug);

alter table content.account_bookmarks
  drop constraint if exists account_bookmarks_article_slug_fkey;
alter table content.account_bookmarks
  add constraint account_bookmarks_article_slug_fkey
  foreign key (article_slug) references content.articles (slug) on delete cascade;

-- ---------------------------------------------------------------------------
-- Topic follows
-- ---------------------------------------------------------------------------

create table if not exists content.account_topic_follows (
  owner_address text not null,
  topic_id uuid not null references content.topics (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_address, topic_id)
);

create index if not exists account_topic_follows_topic_idx
  on content.account_topic_follows (topic_id);

revoke all on content.account_bookmark_collections, content.account_topic_follows
  from public, anon, authenticated;

grant select, insert, update, delete
  on content.account_bookmark_collections, content.account_topic_follows
  to decipedia_backend;
grant select on content.account_bookmark_collections, content.account_topic_follows
  to decipedia_indexer;
