# Decipedia

Decipedia is a Next.js App Router frontend for a community knowledge commons. The interface runs in an explicitly labeled demo mode by default. Fixture content and locally created articles, revisions, bookmarks, drafts, preferences, activity, and notifications are stored in this browser only and are never presented as verified on-chain data.

## Development

```bash
pnpm install
pnpm dev
```

For a full local environment (dependencies, `.env` secrets, the local Postgres
stack (Supabase CLI) with all migrations, starter content, and the local Gno realm
node), run `pnpm setup` once — or again any time; it is idempotent. It leaves
`gnodev` running detached on port 26657 but does not start the dev servers:
run `pnpm dev`, `pnpm backend:dev` and optionally `pnpm gno:indexer` yourself.

Useful checks:

```bash
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test:all` runs the backend, frontend, Gno, and Playwright e2e suites. Playwright creates `.env.e2e` from `.env.e2e.example` on first run; API-mode e2e still needs local Supabase with migrations and imported content. Gno tests use `GNOROOT`, `--gnoroot=PATH`, or an existing checkout in a standard location; if none is usable, `test:all` clones the Gno source into the ignored `.gno-source/` directory. Set `DECIPEDIA_TEST_DATABASE_URL` to include the DB-backed backend suites. Stop `pnpm dev` before e2e; Next.js allows only one dev server for this project. API-mode e2e reuses a healthy backend already listening on `BACKEND_API_URL`, or starts one from `.env.e2e`. Use flags such as `--skip-e2e`, `--skip-gno`, or `--e2e=demo` to narrow the run.

## Routes

The App Router owns navigation and 404 behavior. The shared shell is in `app/decipedia-app.tsx`; page views are rendered by their route files under `app/`. Article content is rendered as sanitized GitHub-flavored Markdown.

## Data and integrations

Content and account storage are configured independently. `NEXT_PUBLIC_CONTENT_MODE` selects `demo` or `api` content and must be set explicitly for production. `NEXT_PUBLIC_ACCOUNT_MODE` selects `wallet` (default: profile, drafts, bookmarks, preferences and notifications are stored by the backend and require wallet sign-in) or `local` (browser-only demo data).

Demo content mode keeps demo article revisions, activity, and notifications in browser demo storage. API content mode uses the approved contract in `openapi/openapi.yaml`, server-only HTTP repositories in `lib/api-repositories.ts`, and same-origin Next.js route handlers under `/api/content/*`; public pages never fall back to demo fixtures after an API error. Configure the server-only `BACKEND_API_URL` to the approved backend base URL ending in `/v1/`. Private identity, contribution, notification, draft, bookmark, and preference calls authenticate with the wallet session described below. The contract file describes expected API behavior but does not prove that a backend or staging deployment is live. Publication writes and wallet transactions remain disabled until the deployed realm and transaction contract are separately confirmed.

### Wallet authentication

Sign-in is a wallet challenge, not a bearer address. The browser calls `POST /api/auth/challenge`, which rate-limits the caller and proxies `POST /v1/auth/challenge` on the backend; the backend stores a nonce and a secret hash in `content.auth_challenges` (5-minute expiry, single use). The wallet adapter then calls the realm's `Login(nonce)` function through Adena's `DoContract`, and the browser posts the transaction hash to `POST /api/auth/verify`. The backend confirms the transaction succeeded on the configured realm, checks the signer/nonce, consumes the challenge, and returns an HMAC session token (7-day TTL) stored in the httpOnly `deci_session` cookie. Private `/api/content/*` calls forward it as `Authorization: Bearer`; the cookie is deleted on sign-out or account switch. Sessions are stored in `content.auth_sessions` and revoked on sign-out (`POST /v1/me/logout`). The backend's `/v1/auth/*` endpoints require the `x-internal-key` header (`INTERNAL_API_KEY`), which only the Next.js server sends.

The sign-in rate limiter is in-memory and per server instance, so on Vercel also add a WAF rate-limit rule for `/api/auth/*`. It keys on `x-forwarded-for`; the edge must overwrite client-supplied values (Vercel does — verify this on any other host, and note that requests without a forwarded IP share one bucket).

Account data lives in the backend's `content.account_*` tables, keyed by the wallet address from the verified session token. Access control is enforced in the backend; the database is never exposed to browsers.

## Backend

The Node.js content backend lives in `backend/` (`pnpm --filter @decipedia/backend dev|start|test`). It reads the repo-root `.env.development.local` first, then `backend/.env.local` for backend-only overrides — see `backend/.env.example` for the required variables (`DATABASE_URL`, `SESSION_SECRET`, `INTERNAL_API_KEY`, `BACKEND_PORT`, `CORS_ALLOWED_ORIGINS`, Gno RPC/realm settings). Apply migrations in `supabase/migrations/` before first use, then seed editorial content with `node backend/scripts/import-content.mjs`. Imported revisions are always `unverified`; only the trusted chain indexer path (`backend/src/services/indexing-service.mjs`) may confirm transactions. Contributor profiles are linked to accounts via claim tokens issued by `node backend/scripts/issue-claim-token.mjs`, redeemed through `POST /v1/me/contributor-link`, and manageable from Settings → Profile in API mode.

### Community workflows

API mode includes community reviews, article discussions, knowledge-graph relationship proposals, and notification preferences. Review requests are issued by article authors (`POST /v1/me/articles/{slug}/review-requests`); any signed-in contributor may submit a verdict through their review inbox. Discussions support threaded comments, author deletes, and user reports (`POST /v1/me/discussions/{id}/reports`). Moderators — wallet addresses with a row in `content.moderators` — get a report inbox (`GET /v1/me/moderation/reports`), can hide/restore comments (`POST /v1/me/discussions/{id}/moderation`), and resolve or dismiss reports (`POST /v1/me/discussion-reports/{id}/resolve|dismiss`). Every hide/restore is appended to `content.discussion_moderation_actions` with the moderator's wallet address; report decisions record `resolved_by_address`/`resolved_at`/`resolution_note`. Grant moderator rights by inserting the wallet address into `content.moderators`.

Notification preferences live in `content.account_preferences` and are managed at `/settings/notifications` (`GET`/`PUT /v1/me/preferences`). `notify_article_updates`, `notify_review_activity`, and `notify_discussion_replies` gate their respective notification events; `notify_followed_topics` is stored but gates nothing until topic following ships (the UI control is hidden until then). Preferences default to enabled when no row exists.

Relationship proposals between articles start as `proposed` and require a decision from an author of either endpoint (`GET /v1/me/articles/{slug}/relations` shows the caller's pending proposals alongside accepted edges; `PATCH /v1/me/relations/{id}`). Only `accepted` edges feed the public relations endpoint and the knowledge graph.

### Chain indexer

`node backend/scripts/gno-indexer.mjs` polls `content.article_revisions` for `pending` revisions carrying a transaction hash, verifies each against the Gno RPC (`GNO_RPC_URL`, default `https://gno.land`), checks that the configured realm state (`GNO_REALM_PATH`, optional `GNO_INDEXER_STATE_PATH` template) contains the revision's stored content hash, and records the outcome through `recordChainConfirmation` — which is idempotent and safe to retry. Run it with `DATABASE_URL` pointed at the `decipedia_indexer` login role in production (see `supabase/migrations/20261208000000_backend_roles.sql`); the API itself should use a `decipedia_backend` login so it cannot write verification columns. Set `GNO_INDEXER_ONCE=1` for a single pass (e.g. cron).

### Reference checker worker

`pnpm --filter @decipedia/backend worker:references` runs the source-health checker as a separate scheduled process — it is not part of the API server or the Gno indexer. It connects with `REFERENCE_CHECKER_DATABASE_URL`, which must point at a **login role that is a member of the NOLOGIN group role `decipedia_reference_checker`** (created by `supabase/migrations/20261214000000_reference_checks.sql`). That role may only:

- `USAGE` on schema `content`
- `SELECT` on `content.articles`, `content.article_revisions`, `content.reference_checks`
- `INSERT, UPDATE` on `content.reference_checks`

It cannot read sessions, write articles/revisions, or touch any other table. To provision it:

```sql
create role decipedia_checker_worker login password '<secret>';
grant decipedia_reference_checker to decipedia_checker_worker;
```

Then set `REFERENCE_CHECKER_DATABASE_URL=postgresql://decipedia_checker_worker:<secret>@<host>:5432/postgres` and schedule the worker however you like — cron example (hourly):

```cron
17 * * * * cd /opt/decipedia/backend && REFERENCE_CHECKER_DATABASE_URL=... node src/workers/reference-checker-worker.mjs --once
```

`--once` performs a single pass and exits; without it the worker loops every `REFERENCE_CHECK_INTERVAL_MS` (default 1h). Each pass checks up to `REFERENCE_CHECK_BATCH` unchecked reference URLs (default 100) and, when `REFERENCE_RECHECK_HOURS` is set, up to `REFERENCE_STALE_BATCH` stale checks. `REFERENCE_CHECK_CONCURRENCY` (default 4) bounds parallel outbound requests. The checker resolves each host once, rejects private/loopback/link-local destinations, pins the validated IPs into the socket connect (DNS-rebinding safe), tries HEAD and falls back to GET on 405/501, and re-validates every redirect hop.

### Content readiness

`content-import/` currently ships a single starter editorial article. `decipedia-content/` is a scaffold for a real approved corpus (manifest + Markdown + `editorial-provenance.csv`); import it with `node backend/scripts/import-content.mjs ./decipedia-content`. Do not present starter or scaffold content as genuine community publications.

### Gno realm

`decipedia-gno/` contains a deployable Gno realm. It implements `PublishArticle` (owner-only revision publication), `PublishReviewedRevision` (proposer + review-hash path for reviewed merges), `ForkArticle` (forks an existing article revision, recording `ForkOrigin`), `GrantEditor`/`RevokeEditor` (owner-managed merge rights), the stateless `Login` sign-in attestation, plus query/`Render` functions and the exact `decipedia-content-hash/v1` canonicalization the indexer compares against. The local module path is `gno.land/r/dev/articles`; shared-network deployments must use an address-owned namespace such as `gno.land/r/<your-g1-address>/articles`. Install the Gno toolchain, then run `pnpm gno:test` and `pnpm gno:local`. See `decipedia-gno/README.md` for signatures, state layout, local RPC commands, deployment instructions and indexer wiring.

### Staging deployment

`render.yaml` is a Render blueprint with four services, each using a **distinct least-privilege Postgres login role**:

| Service | Command | Database role |
| --- | --- | --- |
| `decipedia-api-staging` (web) | `pnpm --filter @decipedia/backend start` | `DATABASE_URL` → login member of `decipedia_backend` |
| `decipedia-gno-indexer-staging` (worker) | `pnpm gno:indexer` | `DATABASE_URL` → login member of `decipedia_indexer` |
| `decipedia-reference-checker-staging` (worker) | `pnpm --filter @decipedia/backend worker:references` | `REFERENCE_CHECKER_DATABASE_URL` → login member of `decipedia_reference_checker` |
| `decipedia-embedding-worker-staging` (worker) | `pnpm --filter @decipedia/backend worker:embeddings` | `DATABASE_URL` → login member of `decipedia_embedding_worker` |

Provision the login roles once against the staging database (the NOLOGIN group roles are created by `supabase/migrations/20261208000000_backend_roles.sql`, `20261214000000_reference_checks.sql` and the embedding migration):

```sql
create role decipedia_api_login login password '<secret-1>';
grant decipedia_backend to decipedia_api_login;
create role decipedia_indexer_login login password '<secret-2>';
grant decipedia_indexer to decipedia_indexer_login;
create role decipedia_checker_worker login password '<secret-3>';
grant decipedia_reference_checker to decipedia_checker_worker;
create role decipedia_embedding_worker_login login password '<secret-4>';
grant decipedia_embedding_worker to decipedia_embedding_worker_login;
```

Fill in the `sync:false` env vars in the Render dashboard, apply `supabase/migrations/` to the staging database first, then set the frontend's `BACKEND_API_URL` to `https://<api-service>/v1/` and update `openapi/openapi.yaml`'s `servers:` entry.

Required environment per service:

- **API**: `DATABASE_URL` (backend login), `CORS_ALLOWED_ORIGINS`, `SESSION_SECRET`, `INTERNAL_API_KEY`, `GNO_CHAIN_ID`, `GNO_RPC_URL`, `GNO_REALM_PATH` (or `GNO_ARTICLE_REALM`), optional `GNO_TX_EXPLORER_URL`.
- **Indexer**: `DATABASE_URL` (indexer login — never the API role; it is the only writer of revision verification columns), `GNO_CHAIN_ID`, `GNO_RPC_URL`, `GNO_REALM_PATH` (or `GNO_ARTICLE_REALM`). Optional `GNO_INDEXER_INTERVAL_MS` (15s), `GNO_INDEXER_BATCH_SIZE` (25), `GNO_INDEXER_ONCE=1` for a single pass.
- **Reference checker**: `REFERENCE_CHECKER_DATABASE_URL` (checker login). Optional `REFERENCE_CHECK_INTERVAL_MS` (1h), `REFERENCE_CHECK_BATCH` (100), `REFERENCE_CHECK_CONCURRENCY` (4), `REFERENCE_RECHECK_HOURS`, `REFERENCE_STALE_BATCH`.
- **Embedding worker**: `DATABASE_URL` (embedding login), `EMBEDDING_API_URL`, `EMBEDDING_API_KEY`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS` (must match the API's semantic-search config). Optional `EMBEDDING_INTERVAL_MS` (5m), `EMBEDDING_BATCH` (25). Without provider credentials the worker logs and exits 0; semantic search returns no vector results until it runs.

Shutdown behavior: the API drains on `SIGINT`/`SIGTERM` (`server.close` then pool end); the workers trap `SIGINT`/`SIGTERM`, stop scheduling new passes and close their database pool before exiting. Render sends `SIGTERM` on deploy/scale-down and `SIGKILL` after the shutdown grace period, so keep worker passes short.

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
