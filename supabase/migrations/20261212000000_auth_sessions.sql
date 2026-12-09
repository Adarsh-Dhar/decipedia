create table if not exists content.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  address text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create index if not exists auth_sessions_address_idx
  on content.auth_sessions (address) where revoked_at is null;
revoke all on content.auth_sessions from public, anon, authenticated;
grant select, insert, update, delete on content.auth_sessions to decipedia_backend;
