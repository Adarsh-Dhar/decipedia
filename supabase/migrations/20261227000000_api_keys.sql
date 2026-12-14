-- Public developer API (v13 phase 5): API key expiry + DB-backed rate limits.
--
-- content.api_keys already stores only the SHA-256 of each key. This adds
-- optional expiry and a fixed-window counter table so rate limits are shared
-- across backend instances (no in-memory counters).

alter table content.api_keys
  add column if not exists expires_at timestamptz;

create table if not exists content.api_key_windows (
  key_id uuid not null references content.api_keys (id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null default 0,
  primary key (key_id, window_start)
);
create index if not exists api_key_windows_start_idx
  on content.api_key_windows (window_start);

revoke all on content.api_key_windows from public, anon, authenticated;
grant select, insert, update, delete on content.api_key_windows to decipedia_backend;
grant select on content.api_keys to decipedia_backend;
