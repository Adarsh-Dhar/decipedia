create table if not exists content.auth_challenges (
  nonce text primary key,
  address text not null,
  secret_hash text not null,
  chain_id text not null,
  realm_path text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists auth_challenges_address_created_idx
  on content.auth_challenges (address, created_at desc);

revoke all on content.auth_challenges from public, anon, authenticated;
grant select, insert, update, delete on content.auth_challenges to decipedia_backend;
