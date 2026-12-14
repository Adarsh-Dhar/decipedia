-- Attribution certificates (v13 phase 4).
--
-- A certificate is a deterministic, Ed25519-signed statement that a specific
-- verified article revision was produced by specific contributors. The
-- payload (minus signature) is canonical JSON; certificate_id is
-- 'sha256-' + hex(sha256(canonical payload)). Issued certificates are stored
-- so GET /v1/certificates/:id and POST /v1/certificates/verify can resolve
-- them without re-deriving issuance time. The signing key lives only in
-- backend environment variables — never in this table.

create table if not exists content.attribution_certificates (
  certificate_id text primary key check (certificate_id ~ '^sha256-[0-9a-f]{64}$'),
  revision_id uuid not null references content.article_revisions (id) on delete cascade,
  article_id uuid not null references content.articles (id) on delete cascade,
  payload jsonb not null,
  signature text not null check (signature ~ '^[0-9a-f]+$'),
  key_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists attribution_certificates_article_idx
  on content.attribution_certificates (article_id, created_at desc);
create index if not exists attribution_certificates_revision_idx
  on content.attribution_certificates (revision_id);

revoke all on content.attribution_certificates from public;
grant select, insert on content.attribution_certificates to decipedia_backend;
grant select on content.attribution_certificates to decipedia_indexer;
