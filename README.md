# Decipedia

Decipedia is a Next.js App Router frontend for a community knowledge commons. The interface runs in an explicitly labeled demo mode by default. Fixture content and locally created articles, revisions, bookmarks, drafts, preferences, activity, and notifications are stored in this browser only and are never presented as verified on-chain data.

## Development

```bash
pnpm install
pnpm dev
```

Useful checks:

```bash
pnpm typecheck
pnpm test
pnpm build
```

## Routes

The App Router owns navigation and 404 behavior. The shared shell is in `app/decipedia-app.tsx`; page views are rendered by their route files under `app/`. Article content is rendered as sanitized GitHub-flavored Markdown.

## Data and integrations

Content and account storage are configured independently. `NEXT_PUBLIC_CONTENT_MODE` selects `demo` or `api` content and must be set explicitly for production. `NEXT_PUBLIC_ACCOUNT_MODE` selects `local` or `supabase`; it defaults to Supabase when the Supabase public URL and key are configured, and to local demo-account storage otherwise. This lets demo articles run with real Supabase authentication, profiles, drafts, bookmarks, and reading preferences.

Demo content mode keeps demo article revisions, activity, and notifications in browser demo storage. API content mode uses the approved contract in `openapi/openapi.yaml`, server-only HTTP repositories in `lib/api-repositories.ts`, and same-origin Next.js route handlers under `/api/content/*`; public pages never fall back to demo fixtures after an API error. Configure the server-only `BACKEND_API_URL` to the approved backend base URL ending in `/v1/`. Protected identity, contribution, and notification calls validate the Supabase session server-side and forward its access JWT for independent backend verification. Drafts, bookmarks, and reading preferences remain Supabase-owned. The contract file describes expected API behavior but does not prove that a backend or staging deployment is live. Publication writes and wallet transactions remain disabled until the deployed realm and transaction contract are separately confirmed.

The Supabase account tables use owner-scoped RLS, with matching explicit user filters in account queries. Supabase browser and server clients use the live account-table schema in `lib/supabase/database.types.ts`. Do not expose Supabase secret/service-role keys or other credentials in `NEXT_PUBLIC_*` variables.

## Backend

The Node.js content backend lives in `backend/` (`pnpm --filter @decipedia/backend dev|start|test`). It reads the repo-root `.env.development.local` first, then `backend/.env.local` for backend-only overrides — see `backend/.env.example` for the required variables (`DATABASE_URL`, `SUPABASE_URL`, JWT settings, `BACKEND_PORT`, `CORS_ALLOWED_ORIGINS`). Apply migrations in `supabase/migrations/` before first use, then seed editorial content with `node backend/scripts/import-content.mjs`. Imported revisions are always `unverified`; only the trusted chain indexer path (`backend/src/services/indexing-service.mjs`) may confirm transactions. Contributor profiles are linked to accounts via claim tokens issued by `node backend/scripts/issue-claim-token.mjs`, redeemed through `POST /v1/me/contributor-link`, and manageable from Settings → Profile in API mode.

### Chain indexer

`node backend/scripts/gno-indexer.mjs` polls `content.article_revisions` for `pending` revisions carrying a transaction hash, verifies each against the Gno RPC (`GNO_RPC_URL`, default `https://gno.land`), checks that the configured realm state (`GNO_REALM_PATH`, optional `GNO_INDEXER_STATE_PATH` template) contains the revision's stored content hash, and records the outcome through `recordChainConfirmation` — which is idempotent and safe to retry. Run it with `DATABASE_URL` pointed at the `decipedia_indexer` login role in production (see `supabase/migrations/20261208000000_backend_roles.sql`); the API itself should use a `decipedia_backend` login so it cannot write verification columns. Set `GNO_INDEXER_ONCE=1` for a single pass (e.g. cron).

### Content readiness

`content-import/` currently ships a single starter editorial article. `decipedia-content/` is a scaffold for a real approved corpus (manifest + Markdown + `editorial-provenance.csv`); import it with `node backend/scripts/import-content.mjs ./decipedia-content`. Do not present starter or scaffold content as genuine community publications.

### Gno realm

`decipedia-gno/` contains a deployable Gno realm. It implements `PublishArticle` plus query/`Render` functions and the exact `decipedia-content-hash/v1` canonicalization the indexer compares against. The local module path is `gno.land/r/dev/articles`; shared-network deployments must use an address-owned namespace such as `gno.land/r/<your-g1-address>/articles`. Install the Gno toolchain, then run `pnpm gno:test` and `pnpm gno:local`. See `decipedia-gno/README.md` for signatures, state layout, local RPC commands, deployment instructions and indexer wiring.

### Staging deployment

`render.yaml` is a Render blueprint for the backend (`pnpm --filter @decipedia/backend start`, health check `/v1/health`). Fill in the `sync:false` env vars, apply `supabase/migrations/` to the staging database first, then set the frontend's `BACKEND_API_URL` to `https://<service>/v1/` and update `openapi/openapi.yaml`'s `servers:` entry.

The staging smoke suite runs with `STAGING_BASE_URL` and optionally
`STAGING_API_URL`: `pnpm test:e2e:staging`. CI skips that job's test step until
those secrets are configured. Before mainnet, run
`pnpm gno:benchmark` against the local realm; `gnodev` supplies the local
account and no faucet is involved. Give the benchmark a local `gnokey` name
with `GNO_KEY` when running it. It simulates 1KB, 5KB, 10KB, 25KB and 50KB
`PublishArticle` calls and reports gas, storage delta and total transaction
cost without broadcasting. Override the Gno environment variables only when
deliberately benchmarking a shared network.

See `.env.example` for supported configuration names. No wallet or backend credentials are required for demo content.

For local publication verification, run `pnpm gno:indexer` separately from the
API. It loads `.env.development.local` and `backend/.env.local`, verifies that
the RPC reports network `dev`, and polls the local publication intents every
five seconds using the defaults in `backend/.env.example`.
