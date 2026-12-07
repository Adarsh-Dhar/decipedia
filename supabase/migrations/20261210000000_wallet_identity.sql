-- Wallet-address identity.
--
-- Sign-in via Supabase auth is removed: the connected Gno wallet address is
-- the account identity. The three columns that referenced auth.users now
-- store the wallet address as text:
--
--   content.contributors.auth_user_id      -> owner_address
--   content.notifications.recipient_user_id -> recipient_address
--   content.publication_intents.owner_user_id -> owner_address
--
-- Existing rows keep their values cast to text; production data should be
-- empty or re-keyed before this migration runs.

alter table content.contributors
  drop constraint if exists contributors_auth_user_id_fkey,
  drop constraint if exists contributors_auth_user_id_key;

alter table content.contributors
  alter column auth_user_id type text using auth_user_id::text;
alter table content.contributors
  rename column auth_user_id to owner_address;

alter table content.contributors
  add constraint contributors_owner_address_key unique (owner_address);

alter table content.notifications
  drop constraint if exists notifications_recipient_user_id_fkey;

alter table content.notifications
  alter column recipient_user_id type text using recipient_user_id::text;
alter table content.notifications
  rename column recipient_user_id to recipient_address;

alter table content.publication_intents
  drop constraint if exists publication_intents_owner_user_id_fkey;

alter table content.publication_intents
  alter column owner_user_id type text using owner_user_id::text;
alter table content.publication_intents
  rename column owner_user_id to owner_address;

-- ---------------------------------------------------------------------------
-- Private account data keyed by wallet address: drafts, bookmarks, preferences.
-- ---------------------------------------------------------------------------

create table if not exists content.account_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_address text not null,
  title text not null default '',
  summary text not null default '',
  topic text not null default '',
  tags text[] not null default '{}',
  reference_urls text[] not null default '{}',
  content text not null default '',
  article_slug text,
  saved_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists account_drafts_owner_updated_idx
  on content.account_drafts (owner_address, updated_at desc);

create table if not exists content.account_bookmarks (
  owner_address text not null,
  article_slug text not null,
  created_at timestamptz not null default now(),
  primary key (owner_address, article_slug)
);

create table if not exists content.account_preferences (
  owner_address text primary key,
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  updated_at timestamptz not null default now()
);

revoke all on content.account_drafts, content.account_bookmarks, content.account_preferences
  from public, anon, authenticated;

grant select, insert, update, delete
  on content.account_drafts, content.account_bookmarks, content.account_preferences
  to decipedia_backend;
